/**
 * What the drawing instructions of one PDF page say about its pictures and its text: whether there is a picture worth
 * reading, how much of the page it covers, and whether the page's text can be seen at all. Read from the page's
 * operator list, the same list unpdf walks to find a page's pictures.
 */

/** A PDF transformation matrix, [a, b, c, d, e, f]. */
export type Matrix = [number, number, number, number, number, number];

export interface OperatorList {
  fnArray: ArrayLike<number>;
  argsArray: ArrayLike<unknown>;
}

export interface PictureFacts {
  /** The largest picture painted has at least 200 by 200 pixels' worth of area, as `pdfPageScan` requires. */
  hasPicture: boolean;
  /** How much of the page the largest picture covers, 0 to 1. */
  coverage: number;
  /**
   * At least half of the page's characters are drawn in the invisible text mode, or before the last picture that
   * covers most of the page is painted, so that the picture hides them. False for a page with no text.
   */
  hiddenText: boolean;
  /**
   * Where the largest picture sits on the page, when there is one worth reading: the matrix that carries the unit
   * square a picture is drawn into (its bottom left at 0, 0 and its top right at 1, 1) to the page's own
   * coordinates. A scan's picture is often larger than the part of the page that is shown, or turned.
   */
  placement?: Matrix;
}

/** The smallest picture area `pdfPageScan` reads, in pixels. */
const MIN_PICTURE_AREA = 200 * 200;
/** Pictures covering at least this share of the page decide what hides the text under them. */
const COVERING = 0.8;

const multiply = (outer: Matrix, inner: ArrayLike<number>): Matrix => {
  const [a, b, c, d, e, f] = outer;
  const [a2, b2, c2, d2, e2, f2] = Array.from(inner);
  return [a * a2 + c * b2, b * a2 + d * b2, a * c2 + c * d2, b * c2 + d * d2, a * e2 + c * f2 + e, b * e2 + d * f2 + f];
};

/** The area the unit square covers once the matrix is applied: where a picture lands on the page. */
function unitSquareArea(m: Matrix): number {
  const [a, b, c, d, e, f] = m;
  const xs = [e, a + e, c + e, a + c + e];
  const ys = [f, b + f, d + f, b + d + f];
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

/** How many characters a text-showing operator draws: the glyphs among its arguments, which also hold spacing numbers. */
function glyphCount(args: unknown): number {
  let n = 0;
  for (const a of Array.isArray(args) ? args : []) {
    if (Array.isArray(a)) {
      for (const g of a) {
        const u = (g as { unicode?: unknown } | null)?.unicode;
        if (typeof u === 'string') n += u.replace(/\s/g, '').length;
      }
    }
  }
  return n;
}

/** The invisible text rendering mode of the PDF specification. */
const INVISIBLE = 3;

/**
 * Walks a page's operator list. `ops` names the operators (pdf.js's `OPS`); `view` is the page's box, [x0, y0, x1, y1].
 */
export function pictureFacts(list: OperatorList, ops: Record<string, number>, view: number[]): PictureFacts {
  const pageArea = Math.abs((view[2] - view[0]) * (view[3] - view[1])) || 1;
  const shows = new Set([ops.showText, ops.showSpacedText, ops.nextLineShowText, ops.nextLineSetSpacingShowText]);
  const stack: { ctm: Matrix; mode: number }[] = [];
  let state: { ctm: Matrix; mode: number } = { ctm: [1, 0, 0, 1, 0, 0], mode: 0 };
  let largest: { pixels: number; area: number; ctm: Matrix | null } = { pixels: 0, area: 0, ctm: null };
  let lastCovering = -1;
  const texts: { at: number; chars: number; invisible: boolean }[] = [];

  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    const args = list.argsArray[i];
    if (fn === ops.save) stack.push(state);
    else if (fn === ops.restore || fn === ops.paintFormXObjectEnd) state = stack.pop() ?? state;
    else if (fn === ops.transform) state = { ...state, ctm: multiply(state.ctm, args as number[]) };
    else if (fn === ops.paintFormXObjectBegin) {
      stack.push(state);
      const matrix = (args as (number[] | null)[])[0];
      if (matrix) state = { ...state, ctm: multiply(state.ctm, matrix) };
    } else if (fn === ops.setTextRenderingMode) state = { ...state, mode: (args as number[])[0] };
    else if (shows.has(fn)) {
      const chars = glyphCount(args);
      if (chars > 0) texts.push({ at: i, chars, invisible: state.mode === INVISIBLE });
    } else if (fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject || fn === ops.paintImageMaskXObject) {
      const a = args as unknown[];
      // An image XObject is named, then sized; an inline image carries its own size, as does an image mask: a stencil
      // of the page's ink, which is how a scan compressed as JBIG2 often holds its text.
      const inline = fn === ops.paintImageXObject ? null : (a[0] as { width?: number; height?: number } | null);
      const pixels = inline ? (inline.width ?? 0) * (inline.height ?? 0) : Number(a[1]) * Number(a[2]);
      const area = Math.min(1, unitSquareArea(state.ctm) / pageArea);
      if (pixels > largest.pixels) largest = { pixels, area, ctm: state.ctm };
      if (area >= COVERING && pixels >= MIN_PICTURE_AREA) lastCovering = i;
    }
  }

  const total = texts.reduce((n, t) => n + t.chars, 0);
  const hidden = texts
    .filter((t) => t.invisible || (lastCovering >= 0 && t.at < lastCovering))
    .reduce((n, t) => n + t.chars, 0);
  return {
    hasPicture: largest.pixels >= MIN_PICTURE_AREA,
    coverage: largest.area,
    hiddenText: total > 0 && hidden / total >= 0.5,
    ...(largest.pixels >= MIN_PICTURE_AREA && largest.ctm ? { placement: largest.ctm } : {}),
  };
}

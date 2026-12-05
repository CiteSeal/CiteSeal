/**
 * Where the words read on a scanned PDF page sit on the page as a reader shows it. The recognizer reads the page's
 * picture, so a word's box is a place in that picture; the page shown is the part of the PDF's page inside its crop
 * box, turned as the page says. The two are the same only when the picture fills exactly what is shown. A scanner
 * often writes a picture of the whole sheet with a crop box a few points inside it, and then a word placed by its
 * fractions of the picture stands several points off the word on the screen.
 */
import type { ScanWord } from '../../shared/types';
import type { Matrix } from './pdfpage';

/** A scanned page's picture on its page: how the picture is drawn, the box that is shown, and the page's turn. */
export interface PagePicture {
  /** The matrix that carries the picture's unit square to the page's own coordinates (`PictureFacts.placement`). */
  placement: Matrix;
  /** The box of the page that is shown, [x0, y0, x1, y1], in the page's own coordinates. */
  view: number[];
  /** The page's rotation: 0, 90, 180 or 270. */
  rotate: number;
}

/** Closer than this, as a fraction of the page, the picture is taken to fill the page as shown. */
const SAME = 1e-4;

/** A place in the picture, as fractions from its top left, as fractions of the page as shown from its top left. */
export function pictureToShown(p: PagePicture): (fx: number, fy: number) => { x: number; y: number } {
  const [a, b, c, d, e, f] = p.placement;
  const [x0, y0, x1, y1] = p.view;
  const turn = ((p.rotate % 360) + 360) % 360;
  return (fx, fy) => {
    // Through the picture's matrix (its top row is at 1) to the page's coordinates, then to fractions of the box.
    const u = (a * fx + c * (1 - fy) + e - x0) / (x1 - x0);
    const v = (b * fx + d * (1 - fy) + f - y0) / (y1 - y0);
    return turn === 90
      ? { x: v, y: u }
      : turn === 180
        ? { x: 1 - u, y: v }
        : turn === 270
          ? { x: 1 - v, y: 1 - u }
          : { x: u, y: 1 - v };
  };
}

/**
 * The words with their boxes as fractions of the page as shown. The same lines are handed back, untouched, when the
 * picture fills the page as shown, which is the usual case.
 */
export function wordsAsShown(lines: ScanWord[][], picture: PagePicture): ScanWord[][] {
  const to = pictureToShown(picture);
  const corners = [to(0, 0), to(1, 1)];
  if (
    Math.abs(corners[0].x) < SAME &&
    Math.abs(corners[0].y) < SAME &&
    Math.abs(corners[1].x - 1) < SAME &&
    Math.abs(corners[1].y - 1) < SAME
  )
    return lines;
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  return lines.map((line) =>
    line.map((w) => {
      const p = to(w.x0, w.y0),
        q = to(w.x1, w.y1);
      return {
        ...w,
        x0: round(Math.min(p.x, q.x)),
        y0: round(Math.min(p.y, q.y)),
        x1: round(Math.max(p.x, q.x)),
        y1: round(Math.max(p.y, q.y)),
      };
    }),
  );
}

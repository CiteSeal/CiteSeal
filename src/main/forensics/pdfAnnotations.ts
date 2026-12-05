/**
 * Highlights and comments written into a PDF as its own annotation objects (ISO 32000-1, 12.5), the standard way:
 * a text highlight is a `/Highlight` annotation whose `/QuadPoints` cover the words, an area is a `/Square`, and a
 * comment is the annotation's `/Contents`, which Adobe Acrobat and other readers show in their comments pane. A
 * reply is a `/Text` annotation pointing back at what it answers (`/IRT`), so readers list it in the thread.
 *
 * The review draws every mark, its numbered tag and its pin into the page itself (`withOriginal`), where nothing a
 * reader does to an annotation can change or remove it. So a marked annotation carries an appearance (`/AP`) that
 * paints nothing: it sits over the drawn mark to be opened and answered, and a reader given an appearance does not
 * paint one of its own over the mark a second time.
 */
import type { PDFDocument, PDFRef } from 'pdf-lib';
import type { PageRegion } from '../../shared/types';
import { boxToPdf, pageGeometry } from './pdfGeometry';

/** The colors highlights are marked in, as the review's swatches. */
export const MARK_RGB: Record<string, [number, number, number]> = {
  yellow: [1, 0.878, 0.4],
  green: [0.651, 0.89, 0.631],
  blue: [0.647, 0.784, 1],
  pink: [1, 0.702, 0.82],
  orange: [1, 0.745, 0.478],
  purple: [0.804, 0.722, 1],
  teal: [0.561, 0.871, 0.827],
};

/** One reply in a mark's thread, as the annotation carries it: who wrote it, when, and what it says. */
export interface AnnotationReply {
  id: string;
  by: string;
  at: string;
  body: string;
}

/** One mark to write into the PDF as an annotation a reader can open and answer. */
export interface AnnotationMark {
  /** The highlight's own id, written as the annotation's name so it can be told apart. */
  id?: string;
  page: number;
  color: string;
  boxes: PageRegion[];
  area: boolean;
  point?: { x: number; y: number; n: number };
  quote?: string;
  comment?: string;
  /** Who made it, by name (the assistant's marks say so). */
  by?: string;
  /** When it was made or last changed, as an ISO instant. */
  at?: string;
  replies?: AnnotationReply[];
}

/** A PDF date (`D:YYYYMMDDHHmmSS+00'00'`) from an ISO instant, in UTC. */
export function pdfDate(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}+00'00'`;
}

const n2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Writes each mark into the document's pages as annotations. A mark on a page the document does not have, or with
 * nowhere to put it (no boxes and no point), is skipped, not an error.
 */
export async function addAnnotationMarks(doc: PDFDocument, marks: AnnotationMark[]): Promise<void> {
  const { PDFString, PDFHexString } = await import('pdf-lib');
  const pages = doc.getPages();
  for (const m of marks) {
    const page = pages[m.page - 1];
    if (!page || (m.boxes.length === 0 && !m.point)) continue;
    const g = pageGeometry(page);
    const [r, gr, b] = MARK_RGB[m.color] ?? MARK_RGB.yellow;
    const rects = m.boxes.map((f) => boxToPdf(g, f));
    // The comment only: a highlight's own words are on the page under it, and are not something its writer said.
    const contents = m.comment ?? '';
    const who = (by?: string, at?: string) => ({
      ...(by ? { T: PDFHexString.fromText(by) } : {}),
      ...(at ? { M: PDFString.of(pdfDate(at)) } : {}),
    });
    const named = m.id ? { NM: PDFString.of(m.id) } : {};

    /** Registers an annotation on the page, with an appearance when one is given. */
    const add = (dict: Record<string, unknown>, ap?: PDFRef): PDFRef => {
      const ref = doc.context.register(
        doc.context.obj({ Type: 'Annot', F: 4, P: page.ref, ...dict, ...(ap ? { AP: { N: ap } } : {}) }),
      );
      page.node.addAnnot(ref);
      return ref;
    };

    /** An appearance that paints nothing: the mark is already drawn in the page, and must not be painted twice. */
    const appearance = (bbox: { x: number; y: number; width: number; height: number }): PDFRef =>
      doc.context.register(
        doc.context.stream('', {
          Type: 'XObject',
          Subtype: 'Form',
          BBox: [n2(bbox.x), n2(bbox.y), n2(bbox.x + bbox.width), n2(bbox.y + bbox.height)],
        }),
      );
    const enclosing = () => {
      const x = Math.min(...rects.map((rc) => rc.x)),
        y = Math.min(...rects.map((rc) => rc.y));
      return {
        x,
        y,
        width: Math.max(...rects.map((rc) => rc.x + rc.width)) - x,
        height: Math.max(...rects.map((rc) => rc.y + rc.height)) - y,
      };
    };

    /**
     * A note's square, 18 points a side, with its top left at a place on the page as shown and so many points to
     * the right of it and below: beside its mark as the reader sees the page, whichever way the page is turned.
     */
    const noteAt = (fx: number, fy: number, right: number, down: number) =>
      boxToPdf(g, {
        x0: fx + right / g.shownWidth,
        y0: fy + down / g.shownHeight,
        x1: fx + (right + 18) / g.shownWidth,
        y1: fy + (down + 18) / g.shownHeight,
      });

    let ref: PDFRef;
    let at: { x: number; y: number; width: number; height: number };
    /** Where the thread's replies start: the top right of the mark as shown, as fractions of the page. */
    let beside: { x: number; y: number };
    if (m.point) {
      // A note beside the pin the review draws, carrying the point's comment.
      at = noteAt(m.point.x, m.point.y, 12, -9);
      beside = { x: m.point.x + 30 / g.shownWidth, y: m.point.y - 9 / g.shownHeight };
      ref = add({
        Subtype: 'Text',
        Rect: [n2(at.x), n2(at.y), n2(at.x + at.width), n2(at.y + at.height)],
        Contents: PDFHexString.fromText(contents || `Point ${m.point.n}`),
        Open: false,
        Name: 'Comment',
        C: [r, gr, b],
        ...who(m.by, m.at),
        ...named,
      });
    } else if (m.area) {
      at = enclosing();
      beside = { x: Math.max(...m.boxes.map((f) => f.x1)), y: Math.min(...m.boxes.map((f) => f.y0)) };
      // An area: a square over the box the review drew.
      const ap = appearance(at);
      ref = add(
        {
          Subtype: 'Square',
          Rect: [n2(at.x), n2(at.y), n2(at.x + at.width), n2(at.y + at.height)],
          C: [n2(r * 0.6), n2(gr * 0.6), n2(b * 0.6)],
          BS: { W: 1.2, S: 'S' },
          Contents: PDFHexString.fromText(contents),
          ...who(m.by, m.at),
          ...named,
        },
        ap,
      );
    } else {
      at = enclosing();
      beside = { x: Math.max(...m.boxes.map((f) => f.x1)), y: Math.min(...m.boxes.map((f) => f.y0)) };
      // A highlight: one quadrilateral per box, in the order readers expect (top left, top right, bottom left,
      // bottom right), over the stroke the review drew on the words.
      const quads = rects.flatMap((rc) => [
        n2(rc.x),
        n2(rc.y + rc.height),
        n2(rc.x + rc.width),
        n2(rc.y + rc.height),
        n2(rc.x),
        n2(rc.y),
        n2(rc.x + rc.width),
        n2(rc.y),
      ]);
      const ap = appearance(at);
      ref = add(
        {
          Subtype: 'Highlight',
          Rect: [n2(at.x), n2(at.y), n2(at.x + at.width), n2(at.y + at.height)],
          QuadPoints: quads,
          C: [r, gr, b],
          Contents: PDFHexString.fromText(contents),
          ...who(m.by, m.at),
          ...named,
        },
        ap,
      );
    }

    // Replies: notes in the mark's thread, placed beside it; readers list them under it wherever they sit.
    (m.replies ?? []).forEach((reply, i) => {
      const note = noteAt(beside.x, beside.y, 4, i * 22);
      add({
        Subtype: 'Text',
        Rect: [n2(note.x), n2(note.y), n2(note.x + note.width), n2(note.y + note.height)],
        Contents: PDFHexString.fromText(reply.body),
        Open: false,
        Name: 'Comment',
        C: [r, gr, b],
        IRT: ref,
        NM: PDFString.of(reply.id),
        ...who(reply.by, reply.at),
      });
    });
  }
}

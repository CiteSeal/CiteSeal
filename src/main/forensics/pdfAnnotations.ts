/**
 * Highlights and comments written into a PDF as its own annotation objects (ISO 32000-1, 12.5), the standard way:
 * a text highlight is a `/Highlight` annotation whose `/QuadPoints` cover the words, an area is a `/Square`, and a
 * comment is the annotation's `/Contents`, which Adobe Acrobat and other readers show in their comments pane. A
 * reply is a `/Text` annotation pointing back at what it answers (`/IRT`), so readers list it in the thread.
 *
 * Each marked annotation carries its own appearance (`/AP`), drawn as the review drew it before, so it looks the
 * same in readers that do not make appearances of their own, and prints (`/F` 4). The numbered tags and pins the
 * review draws on the page are content, not annotations, and stay as they were.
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
  const { PDFName, PDFString, PDFHexString } = await import('pdf-lib');
  const pages = doc.getPages();
  for (const m of marks) {
    const page = pages[m.page - 1];
    if (!page || (m.boxes.length === 0 && !m.point)) continue;
    const g = pageGeometry(page);
    const [r, gr, b] = MARK_RGB[m.color] ?? MARK_RGB.yellow;
    const rects = m.boxes.map((f) => boxToPdf(g, f));
    const contents = m.comment || m.quote || '';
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

    /** A form XObject painting the mark, so readers that do not make their own appearances show it too. */
    const appearance = (
      bbox: { x: number; y: number; width: number; height: number },
      ops: string,
      states: Record<string, { opacity: number; multiply?: boolean }>,
    ): PDFRef => {
      const gs: Record<string, PDFRef> = {};
      for (const [name, s] of Object.entries(states))
        gs[name] = doc.context.register(
          doc.context.obj({
            Type: 'ExtGState',
            CA: s.opacity,
            ca: s.opacity,
            ...(s.multiply ? { BM: PDFName.of('Multiply') } : {}),
          }),
        );
      const resources = doc.context.obj({ ExtGState: doc.context.obj(gs) });
      return doc.context.register(
        doc.context.stream(ops, {
          Type: 'XObject',
          Subtype: 'Form',
          BBox: [n2(bbox.x), n2(bbox.y), n2(bbox.x + bbox.width), n2(bbox.y + bbox.height)],
          Resources: resources,
        }),
      );
    };
    const fill = (rc: { x: number; y: number; width: number; height: number }) =>
      `${n2(rc.x)} ${n2(rc.y)} ${n2(rc.width)} ${n2(rc.height)} re`;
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

    let ref: PDFRef;
    let at: { x: number; y: number; width: number; height: number };
    if (m.point) {
      // A note beside the pin the review draws, carrying the point's comment.
      const p = g.toPdf(m.point.x, m.point.y);
      at = { x: p.x + 12, y: p.y - 9, width: 18, height: 18 };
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
      // An area: a translucent box with its border, as the review drew it.
      const ap = appearance(
        at,
        `q /GS0 gs ${n2(r)} ${n2(gr)} ${n2(b)} rg ${fill(at)} f Q q /GS1 gs ${n2(r * 0.6)} ${n2(gr * 0.6)} ${n2(b * 0.6)} RG 1.2 w ${fill(at)} S Q`,
        { GS0: { opacity: 0.3 }, GS1: { opacity: 0.9 } },
      );
      ref = add(
        {
          Subtype: 'Square',
          Rect: [n2(at.x), n2(at.y), n2(at.x + at.width), n2(at.y + at.height)],
          C: [n2(r * 0.6), n2(gr * 0.6), n2(b * 0.6)],
          IC: [r, gr, b],
          CA: 0.3,
          BS: { W: 1.2, S: 'S' },
          Contents: PDFHexString.fromText(contents),
          ...who(m.by, m.at),
          ...named,
        },
        ap,
      );
    } else {
      at = enclosing();
      // A highlight: one quadrilateral per box, in the order readers expect (top left, top right, bottom left,
      // bottom right), painted as a highlighter's stroke over the words.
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
      const ap = appearance(at, `q /GS0 gs ${n2(r)} ${n2(gr)} ${n2(b)} rg ${rects.map(fill).join(' ')} f Q`, {
        GS0: { opacity: 0.45, multiply: true },
      });
      ref = add(
        {
          Subtype: 'Highlight',
          Rect: [n2(at.x), n2(at.y), n2(at.x + at.width), n2(at.y + at.height)],
          QuadPoints: quads,
          C: [r, gr, b],
          CA: 0.45,
          Contents: PDFHexString.fromText(contents),
          ...who(m.by, m.at),
          ...named,
        },
        ap,
      );
    }

    // Replies: notes in the mark's thread, placed beside it; readers list them under it wherever they sit.
    (m.replies ?? []).forEach((reply, i) => {
      const x = at.x + at.width + 4,
        y = at.y + at.height - 18 - i * 22;
      add({
        Subtype: 'Text',
        Rect: [n2(x), n2(y), n2(x + 18), n2(y + 18)],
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

import { escapeHtml } from '../util';
import type { Annotation, EvidenceRecord, FileNote, Finding, PageRegion, ThreadReply } from '../../shared/types';

/** Everything a reviewer marked on one document, for its PDF. */
export interface DocReviewInput {
  record: EvidenceRecord;
  note: FileNote | null;
  annotations: Annotation[];
  /** The replies under those highlights. Deleted ones are printed as deleted, in their place. */
  replies?: ThreadReply[];
  /** Findings that quote this document, or are about it as a whole. */
  findings: Finding[];
  /** Pictures of area highlights, as PNG data addresses, by highlight id. Made by the viewer. */
  pictures: Record<string, string>;
  memberName(id: string): string;
  /** Set when the original's pages come first, with each highlight drawn on them and numbered. */
  withPages?: boolean;
  exportedAt: string;
  exportedBy: string;
  /** Set when the document is a part of another file: which file, and the pages of it the part holds. */
  partOf?: { name: string; from: number; to: number };
}

const esc = escapeHtml;
const SWATCH: Record<string, string> = {
  yellow: '#ffe066',
  green: '#a6e3a1',
  blue: '#a5c8ff',
  pink: '#ffb3d1',
  orange: '#ffbe7a',
  purple: '#cdb8ff',
  teal: '#8fded3',
};
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const byWho = (by: string, name: (id: string) => string) =>
  by.startsWith('agent:') ? `the AI assistant (for ${name(by.slice(6))})` : name(by);

/** The page a document's review is printed from: its details, then each highlight and finding in page order. */
export function docReviewHtml(d: DocReviewInput): string {
  const { record } = d;
  const marks = [...d.annotations].sort((a, b) => a.page - b.page || a.at.localeCompare(b.at));
  const thread = (a: Annotation) => {
    const replies = (d.replies ?? [])
      .filter((r) => r.target.kind === 'annotation' && r.target.id === a.id)
      .sort((x, y) => x.at.localeCompare(y.at));
    const lines = replies.map((r) =>
      r.deletedAt
        ? `<div class="reply muted">A reply by ${esc(byWho(r.by, d.memberName))} was deleted.</div>`
        : `<div class="reply"><p>${esc(r.body).replace(/\n/g, '<br>')}</p><div class="by">${esc(byWho(r.by, d.memberName))} · ${esc(when(r.at))}${r.editedAt ? ' (edited)' : ''}</div></div>`,
    );
    const settled = a.resolved
      ? `<div class="by">Resolved by ${esc(byWho(a.resolved.by, d.memberName))} · ${esc(when(a.resolved.at))}</div>`
      : '';
    return lines.length || settled ? `<div class="thread">${lines.join('')}${settled}</div>` : '';
  };
  const highlight = (a: Annotation, i: number) => {
    const picture =
      (a.region || a.point) && PNG.test(d.pictures[a.id] ?? '')
        ? `<img src="${d.pictures[a.id]}" alt="${a.point ? `Around point ${a.point.n}` : 'The highlighted area'}">`
        : '';
    const what = a.point
      ? `<div class="area">${picture}<span class="muted">Point ${a.point.n} on the page</span></div>`
      : a.region
        ? `<div class="area">${picture || '<span class="muted">An area of the page</span>'}</div>`
        : `<blockquote>“${esc(a.quote)}”</blockquote>`;
    const copy = a.markedOn
      ? `<div class="muted">Marked on “${esc(a.markedOn.name)}”, a part of this document, on its page ${a.markedOn.page}.</div>`
      : a.evidenceId !== record.id
        ? `<div class="muted">Marked on a copy of this document${a.origin?.page ? `; page ${a.origin.page} here` : ''}.</div>`
        : '';
    return `<article class="item">
  <div class="where">${d.withPages ? `<span class="num">${i + 1}</span>` : ''}<span class="dot" style="background:${SWATCH[a.color] ?? '#ddd'}"></span>Page ${a.page}</div>
  ${what}${copy}
  ${a.comment ? `<p class="comment">${esc(a.comment).replace(/\n/g, '<br>')}</p>` : '<p class="muted">No comment.</p>'}
  <div class="by">${esc(byWho(a.by, d.memberName))} · ${esc(when(a.updatedAt ?? a.at))}${a.updatedAt ? ' (edited)' : ''}</div>
  ${thread(a)}
</article>`;
  };
  const finding = (f: Finding) => {
    const quotes = f.citations
      .filter((c) => c.evidenceId === record.id)
      .map((c) => `<blockquote><span class="muted">Page ${c.page}:</span> “${esc(c.quote)}”</blockquote>`)
      .join('');
    return `<article class="item">
  <div class="where">${esc(f.title)} <span class="tag">${esc(f.status)}</span> <span class="tag">${esc(f.severity)}</span></div>
  <p>${esc(f.summary)}</p>${quotes}
</article>`;
  };
  const n = d.note;
  const details = [
    n?.title ? ['Title', n.title] : null,
    n?.category ? ['Category', n.category] : null,
    n?.tags?.length ? ['Tags', n.tags.join(', ')] : null,
    d.partOf
      ? [
          'Part of',
          `${d.partOf.name}, ${d.partOf.from === d.partOf.to ? `page ${d.partOf.from}` : `pages ${d.partOf.from} to ${d.partOf.to}`}`,
        ]
      : null,
    ['File', record.path || record.name],
    ['SHA-256', record.sha256],
    record.version ? ['Version', record.version] : null,
  ].filter(Boolean) as string[][];

  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${esc(n?.title || record.name)} (review)</title>
<style>
  @page { size: A4; margin: 18mm 18mm 20mm; }
  body { margin: 0; color: #111; font: 10.5pt/1.45 Georgia, 'Times New Roman', serif; }
  h1 { font-size: 16pt; margin: 0 0 4pt; } h2 { font: 600 11pt Helvetica, Arial, sans-serif; margin: 16pt 0 8pt; border-bottom: 1px solid #bbb; padding-bottom: 3pt; }
  table.details { border-collapse: collapse; font: 9pt/1.4 Helvetica, Arial, sans-serif; margin: 6pt 0; }
  table.details td { padding: 1pt 10pt 1pt 0; vertical-align: top; } table.details td:first-child { color: #666; }
  .made { font: 8pt/1.4 Helvetica, Arial, sans-serif; color: #555; margin-top: 6pt; }
  .item { border: 1px solid #ddd; border-radius: 4pt; padding: 7pt 9pt; margin-bottom: 8pt; break-inside: avoid; }
  .where { font: 600 9pt Helvetica, Arial, sans-serif; display: flex; align-items: center; gap: 6pt; margin-bottom: 4pt; }
  .num { background: #1f3a5f; color: #fff; border-radius: 3pt; padding: 0 4pt; font-size: 8pt; }
  .dot { width: 9pt; height: 9pt; border-radius: 50%; border: 1px solid rgba(0,0,0,.2); display: inline-block; }
  .tag { font-weight: 400; color: #555; border: 1px solid #ccc; border-radius: 3pt; padding: 0 3pt; font-size: 7.5pt; text-transform: uppercase; }
  blockquote { margin: 3pt 0; padding: 2pt 0 2pt 8pt; border-left: 3px solid #ccc; }
  .area img { max-width: 100%; max-height: 90mm; border: 1px solid #ccc; display: block; }
  .comment { margin: 5pt 0 3pt; } p { margin: 3pt 0; }
  .thread { margin-top: 5pt; padding-left: 8pt; border-left: 2px solid #e2e2e2; }
  .reply { margin-top: 4pt; } .reply p { margin: 0 0 1pt; }
  .by, .muted { font: 8pt Helvetica, Arial, sans-serif; color: #777; }
</style>
<h1>${d.withPages ? 'Comments and findings: ' : ''}${esc(n?.title || record.name)}</h1>
<table class="details">${details.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>
<div class="made">Comments and findings exported by ${esc(d.exportedBy)} from CiteSeal on ${esc(when(d.exportedAt))}. ${d.withPages ? 'The document comes first, with each highlight drawn on its page and numbered as in the list below.' : 'The document itself is not included; its fingerprint above identifies it.'}${d.partOf ? ` This document is ${d.partOf.from === d.partOf.to ? `page ${d.partOf.from}` : `pages ${d.partOf.from} to ${d.partOf.to}`} of “${esc(d.partOf.name)}”: its page 1 is page ${d.partOf.from} there, and the page numbers below are this document’s own.` : ''}</div>
<h2>Highlights and comments (${marks.length})</h2>
${marks.length ? marks.map(highlight).join('\n') : '<p class="muted">Nothing has been marked on this document.</p>'}
<h2>Findings (${d.findings.length})</h2>
${d.findings.length ? d.findings.map(finding).join('\n') : '<p class="muted">No finding quotes this document.</p>'}
</html>`;
}

const RGB: Record<string, [number, number, number]> = {
  yellow: [1, 0.878, 0.4],
  green: [0.651, 0.89, 0.631],
  blue: [0.647, 0.784, 1],
  pink: [1, 0.702, 0.82],
  orange: [1, 0.745, 0.478],
  purple: [0.804, 0.722, 1],
  teal: [0.561, 0.871, 0.827],
};

/** A highlight to draw on the original: its number in the list at the end, color, and boxes on its page. */
export interface DrawnMark {
  n: number;
  page: number;
  color: string;
  boxes: PageRegion[];
  area: boolean;
  /** A numbered point: drawn as a pin carrying its own number. */ point?: { x: number; y: number; n: number };
}

/**
 * The original PDF with each highlight drawn where it is and numbered, followed by the pages of the
 * review. The original's own pages are not changed otherwise. Throws when the original cannot be read
 * as a PDF, so the caller can export the review alone.
 */
export async function withOriginal(original: Buffer, review: Buffer, marks: DrawnMark[]): Promise<Buffer> {
  const { PDFDocument, StandardFonts, rgb, degrees } = await import('pdf-lib');
  const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();
  for (const m of marks) {
    const page = pages[m.page - 1];
    if (!page || (m.boxes.length === 0 && !m.point)) continue;
    // Boxes are fractions of the page as shown, from its top left: map them through the crop box and rotation.
    const box = page.getCropBox();
    const turn = ((page.getRotation().angle % 360) + 360) % 360;
    const toPdf = (fx: number, fy: number) => {
      const [u, v] =
        turn === 90 ? [fy, fx] : turn === 180 ? [1 - fx, fy] : turn === 270 ? [1 - fy, 1 - fx] : [fx, 1 - fy];
      return { x: box.x + u * box.width, y: box.y + v * box.height };
    };
    const [r, g, b] = RGB[m.color] ?? [1, 0.878, 0.4];
    if (m.point) {
      // A pin: a filled circle in the highlight's color with the point's own number in it.
      const at = toPdf(m.point.x, m.point.y);
      const label = String(m.point.n);
      const size = 8;
      const radius = Math.max(7, font.widthOfTextAtSize(label, size) / 2 + 3.5);
      page.drawCircle({
        x: at.x,
        y: at.y,
        size: radius,
        color: rgb(r, g, b),
        borderColor: rgb(0.12, 0.23, 0.37),
        borderWidth: 1.4,
      });
      page.drawText(label, {
        x: at.x - font.widthOfTextAtSize(label, size) / 2,
        y: at.y - size * 0.36,
        size,
        font,
        color: rgb(0.12, 0.23, 0.37),
      });
      continue;
    }
    for (const f of m.boxes) {
      const a = toPdf(f.x0, f.y0),
        c = toPdf(f.x1, f.y1);
      const x = Math.min(a.x, c.x),
        y = Math.min(a.y, c.y);
      page.drawRectangle({
        x,
        y,
        width: Math.abs(c.x - a.x),
        height: Math.abs(c.y - a.y),
        color: rgb(r, g, b),
        opacity: m.area ? 0.3 : 0.45,
        ...(m.area ? { borderColor: rgb(r * 0.6, g * 0.6, b * 0.6), borderWidth: 1.2, borderOpacity: 0.9 } : {}),
      });
    }
    // The number, in a tag at the top left of the first box, matching the list at the end.
    const first = toPdf(m.boxes[0].x0, m.boxes[0].y0);
    const label = String(m.n);
    const size = 7;
    const w = font.widthOfTextAtSize(label, size) + 4;
    page.drawRectangle({
      x: first.x - w - 1,
      y: first.y - size - 2,
      width: w,
      height: size + 3,
      color: rgb(0.12, 0.23, 0.37),
      rotate: degrees(0),
    });
    page.drawText(label, { x: first.x - w + 1, y: first.y - size, size, font, color: rgb(1, 1, 1) });
  }
  const tail = await PDFDocument.load(review);
  for (const p of await doc.copyPages(tail, tail.getPageIndices())) doc.addPage(p);
  return Buffer.from(await doc.save());
}

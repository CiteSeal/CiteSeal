import type { DocumentPartProposal, DocumentPartsFound, EvidenceRecord } from '../../shared/types';
import type { EvidenceStore } from '../evidence';
import type { ExtractedText } from '../extract';
import { errorText } from '../../shared/text';
import { findParts, type OutlineEntry, type PartPage, type ProposedPart } from './parts';
import { EncryptedPdf, looksLikePdf, pdfPageCount } from './splitPdf';

/** The stamps text recognition found on a page, as the words in each `[stamp: "…"]` line. */
export function stampsOf(pageText: string): string[] {
  return [...pageText.matchAll(/^\[stamp: "(.*)"\]$/gm)].map((m) => m[1]);
}

/**
 * The pages as `findParts` takes them: their text, the stamps on them, whether each was read as a picture, and, when
 * the PDF has been looked at, each page's size.
 */
export function partPagesOf(text: ExtractedText, sizes: { width: number; height: number }[] = []): PartPage[] {
  return text.pages.map((page, i) => ({
    text: page,
    stamps: stampsOf(page),
    picture: text.ocr?.[i + 1] !== undefined,
    ...(sizes[i] ?? {}),
  }));
}

/** About the first 120 characters of a page's text, with the header, footer and stamp lines left out. */
export function firstWords(pageText: string): string {
  const body = pageText
    .replace(/^\s*\[(?:header|footer|stamp)\b.*$/gim, '')
    .replace(/\s+/g, ' ')
    .trim();
  return body.length > 120 ? `${body.slice(0, 119).trimEnd()}…` : body;
}

/**
 * The files attached inside a PDF, by name and size in bytes, in the order the PDF lists them. The PDF reader lists
 * them by name and hands over each one's bytes only when asked, so each is fetched to be measured and let go. A name
 * the PDF leaves out is the key it is listed under; a file whose bytes cannot be had is listed with size 0.
 */
export async function pdfAttachments(pdf: {
  getAttachments(): Promise<unknown>;
  getAttachmentContent(id: string): Promise<unknown>;
}): Promise<{ name: string; size: number }[]> {
  const found = await pdf.getAttachments().catch(() => null);
  if (!found) return [];
  const entries: [string, unknown][] = found instanceof Map ? [...found] : Object.entries(found);
  const out: { name: string; size: number }[] = [];
  for (const [key, value] of entries) {
    const file = value as { filename?: unknown; content?: { byteLength?: number } | null };
    const content =
      file.content ?? ((await pdf.getAttachmentContent(key).catch(() => null)) as { byteLength?: number } | null);
    out.push({
      name: typeof file.filename === 'string' && file.filename !== '' ? file.filename : key,
      size: content?.byteLength ?? 0,
    });
  }
  return out;
}

/**
 * What the PDF itself says about its layout: each page's size as it is shown (a turned page's sides swapped), its
 * top-level bookmarks resolved to the pages they point at, and the files attached inside it. Read from one document
 * proxy; a bookmark that points nowhere is left out.
 */
export async function pdfLayout(bytes: Buffer): Promise<{
  sizes: { width: number; height: number }[];
  outline: OutlineEntry[];
  attachments: { name: string; size: number }[];
}> {
  const { getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  try {
    const sizes: { width: number; height: number }[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const [x0, y0, x1, y1] = page.view;
      const turned = Math.abs(page.rotate) % 180 === 90;
      sizes.push(turned ? { width: y1 - y0, height: x1 - x0 } : { width: x1 - x0, height: y1 - y0 });
    }
    const outline: OutlineEntry[] = [];
    for (const item of (await pdf.getOutline().catch(() => null)) ?? []) {
      try {
        const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
        const target: unknown = dest?.[0];
        const index =
          typeof target === 'number'
            ? target
            : target && typeof target === 'object'
              ? await pdf.getPageIndex(target as Parameters<typeof pdf.getPageIndex>[0])
              : null;
        if (index !== null && item.title) outline.push({ title: item.title, page: index + 1 });
      } catch {
        // A bookmark that cannot be followed is of no use as evidence.
      }
    }
    return { sizes, outline, attachments: await pdfAttachments(pdf) };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** The proposal for a file's text alone, with nothing from the PDF itself: what opening a document can afford. */
export function proposePartsFromText(text: ExtractedText): ProposedPart[] {
  return findParts(partPagesOf(text));
}

/**
 * How many documents a file looks like it holds, for the screen's prompt, from its text already read: only when
 * two or more proposed parts that are not stretches of placeholder pages rest on evidence (0.5 and over) and at
 * least one on a stamp, a bookmark or repeated pages (0.75 and over, the strong kinds). Otherwise undefined. Bookmarks are not looked at, so this never parses
 * the PDF; the full proposal does.
 */
export function holdsDocuments(text: ExtractedText): number | undefined {
  if (text.unit !== 'page' || text.pages.length < 2) return undefined;
  const parts = proposePartsFromText(text);
  // Stretches of placeholder pages are not documents; they are not counted, nor do they make the offer.
  const documents = parts.filter((p) => !p.placeholder && p.confidence >= 0.5);
  return documents.length >= 2 && documents.some((p) => p.confidence >= 0.75) ? documents.length : undefined;
}

const none = (rec: EvidenceRecord, why: string, pages = 0): DocumentPartsFound => ({
  evidenceId: rec.id,
  name: rec.name,
  pages,
  parts: [],
  bookmarks: false,
  unavailable: why,
  attachments: [],
});

/**
 * The proposal laid against the documents already made from the file. A proposed part made as it stands is marked so.
 * A document a person made from other pages than a proposal (a part split in two, two parts joined, a run cut short)
 * is listed as made, and the pages of the proposal it does not cover stay proposed on their own, so that no page is
 * offered twice and a split that would overlap a document is never proposed.
 */
export function settleWithMade(
  found: DocumentPartProposal[],
  made: { from: number; to: number; id: string; name: string }[],
  pageTexts: string[],
): DocumentPartProposal[] {
  const out: DocumentPartProposal[] = [];
  const covered = (n: number) => made.some((m) => m.from <= n && n <= m.to);
  for (const p of found) {
    const same = made.find((m) => m.from === p.from && m.to === p.to);
    if (same) {
      out.push({ ...p, splitAs: { evidenceId: same.id, name: same.name } });
      continue;
    }
    for (let n = p.from; n <= p.to; n++) {
      if (covered(n)) continue;
      let end = n;
      while (end < p.to && !covered(end + 1)) end++;
      out.push(
        n === p.from
          ? { ...p, to: end }
          : {
              ...p,
              from: n,
              to: end,
              title: end === n ? `Page ${n}` : `Pages ${n}–${end}`,
              reasons: [
                `These pages were left over from pages ${p.from}–${p.to} after the documents made from the rest of them.`,
              ],
              firstWords: firstWords(pageTexts[n - 1] ?? ''),
            },
      );
      n = end;
    }
  }
  const kept = new Set(out.flatMap((p) => (p.splitAs ? [p.splitAs.evidenceId] : [])));
  for (const m of made) {
    if (kept.has(m.id)) continue;
    out.push({
      from: m.from,
      to: m.to,
      title: m.name.replace(/\.pdf$/i, ''),
      reasons: [],
      confidence: 1,
      firstWords: firstWords(pageTexts[m.from - 1] ?? ''),
      splitAs: { evidenceId: m.id, name: m.name },
    });
  }
  return out.sort((a, b) => a.from - b.from);
}

/**
 * Where the documents inside an original PDF seem to start and end. Reads the PDF's text first if it has not been
 * read (once, as opening it does), then looks at its pages' sizes and bookmarks, and lists the files attached inside
 * it (they are not unpacked). Changes nothing.
 */
export async function proposeParts(evidence: EvidenceStore, rec: EvidenceRecord): Promise<DocumentPartsFound> {
  if (rec.derivedFrom)
    return none(rec, `"${rec.name}" is a copy the app made, so it is not split; split the original it was made from.`);
  await evidence.ensure(rec);
  const bytes = evidence.readVerified(rec);
  if (!looksLikePdf(bytes)) return none(rec, `"${rec.name}" is not a PDF, so it has no pages to split.`);
  try {
    await pdfPageCount(bytes);
  } catch (err) {
    if (err instanceof EncryptedPdf)
      return none(
        rec,
        `"${rec.name}" is encrypted, so its pages cannot be copied out faithfully. Save an unencrypted copy and add that to the folder.`,
      );
    return none(rec, `"${rec.name}" could not be opened as a PDF: ${errorText(err)}`);
  }
  let text: ExtractedText;
  try {
    text = await evidence.text(rec);
  } catch (err) {
    return none(rec, `"${rec.name}" could not be read: ${errorText(err)}`);
  }
  let layout: Awaited<ReturnType<typeof pdfLayout>> = { sizes: [], outline: [], attachments: [] };
  try {
    layout = await pdfLayout(bytes);
  } catch {
    // Without sizes and bookmarks the text alone still gives a proposal.
  }
  const pages = partPagesOf(text, layout.sizes);
  const found: DocumentPartProposal[] = findParts(pages, layout.outline).map((p) => ({
    from: p.from,
    to: p.to,
    title: p.title,
    reasons: p.reasons,
    confidence: p.confidence,
    ...(p.placeholder ? { placeholder: true as const } : {}),
    firstWords: firstWords(text.pages[p.from - 1] ?? ''),
  }));
  const made = evidence.partsOf(rec).flatMap((e) => {
    const m = /^(\d+)-(\d+)$/.exec(e.derivedFrom?.part ?? '');
    return m ? [{ from: Number(m[1]), to: Number(m[2]), id: e.id, name: e.name }] : [];
  });
  const parts = settleWithMade(found, made, text.pages);
  return {
    evidenceId: rec.id,
    name: rec.name,
    pages: text.pages.length,
    parts,
    bookmarks: layout.outline.length > 0,
    attachments: layout.attachments,
  };
}

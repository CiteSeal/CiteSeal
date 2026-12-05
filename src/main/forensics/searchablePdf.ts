/**
 * A copy of a scanned PDF with the words the recognizer read laid over its pages as a hidden text layer, so any
 * PDF reader can search, select and copy the text while the page still shows the scan. This is the way a
 * "searchable PDF" is made: the text is drawn in rendering mode 3 (invisible), one word to its box, as tall and
 * as wide as it, so what a reader selects lies where the picture shows the word.
 *
 * The copy is made from the words kept beside the original's reading, never by reading again, and nothing about
 * when or where it was made reaches the file: the dates and the producer are fixed values, so the same original
 * and the same words make the same bytes on any computer (as `splitPdf` does for parts).
 */
import type { ScanWord } from '../../shared/types';
import { pageGeometry } from './pdfGeometry';
import { EncryptedPdf } from './splitPdf';

/** The creator and producer written into every searchable copy, in place of the library's own with its version. */
export const SEARCHABLE_ENGINE = 'CiteSeal searchable PDF 1';

/** The words the recognizer read on one page (from 1), each with its box as fractions of the page as shown. */
export interface PageWords {
  page: number;
  words: ScanWord[];
}

/**
 * The original PDF with a hidden text layer over the pages given. Pages with no words are left as they are; a page
 * the document does not have is skipped, not an error. Throws `EncryptedPdf` for an encrypted one.
 */
export async function addSearchableLayer(original: Buffer, pages: PageWords[]): Promise<Buffer> {
  const { PDFDocument, StandardFonts, setCharacterSqueeze, setTextRenderingMode, TextRenderingMode, degrees } =
    await import('pdf-lib');
  // Encryption is told from the document itself, not the class of the error loading it throws: the library's
  // compiled error is not always an instance of its own exported class.
  const doc = await PDFDocument.load(original, { ignoreEncryption: true, updateMetadata: false });
  if (doc.isEncrypted) throw new EncryptedPdf('The PDF is encrypted.');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const supported = new Set(font.getCharacterSet());
  const list = doc.getPages();
  for (const { page: n, words } of pages) {
    const page = list[n - 1];
    if (!page || words.length === 0) continue;
    const g = pageGeometry(page);
    // Invisible text: not painted, but searched, selected and copied like any text. The mode, and each word's
    // width, hold across the text objects drawn below, and are put back afterwards so nothing else is affected.
    page.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
    for (const w of words) {
      // The standard font holds English and Western European text; a character it cannot hold is left out, so the
      // layer never fails on a stray mark the recognizer read.
      const text = Array.from(w.text)
        .filter((c) => supported.has(c.codePointAt(0)!))
        .join('');
      if (!text.trim()) continue;
      const width = (w.x1 - w.x0) * g.shownWidth;
      const height = (w.y1 - w.y0) * g.shownHeight;
      if (!(width > 0) || !(height > 0)) continue;
      const perPt = font.widthOfTextAtSize(text, 1);
      if (!(perPt > 0)) continue;
      // As tall as the box, and stretched or squeezed along the line to be exactly as wide: a word's box is tight to
      // its letters, so text sized to the box's height alone is narrower than the word, and what a reader selects
      // or finds would stop part way through it. The baseline sits a little above the box's bottom, where a word's
      // letters stand, and the text turns with the page.
      const size = height;
      const squeeze = (width / (perPt * size)) * 100;
      if (!Number.isFinite(squeeze) || !(squeeze > 0)) continue;
      page.pushOperators(setCharacterSqueeze(squeeze));
      const at = g.toPdf(w.x0, w.y1 - (0.2 * size) / g.shownHeight);
      page.drawText(text, { x: at.x, y: at.y, size, font, rotate: degrees(g.turn) });
    }
    page.pushOperators(setCharacterSqueeze(100), setTextRenderingMode(TextRenderingMode.Fill));
  }
  const fixed = new Date(0);
  doc.setCreator(SEARCHABLE_ENGINE);
  doc.setProducer(SEARCHABLE_ENGINE);
  doc.setCreationDate(fixed);
  doc.setModificationDate(fixed);
  return Buffer.from(await doc.save());
}

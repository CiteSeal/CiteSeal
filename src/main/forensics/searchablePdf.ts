/**
 * A copy of a scanned PDF with the words the recognizer read laid over its pages as a hidden text layer, so any
 * PDF reader can search, select and copy the text while the page still shows the scan. This is the way a
 * "searchable PDF" is made: the text is drawn in rendering mode 3 (invisible), one word to its box, as tall and
 * as wide as it, so what a reader selects lies where the picture shows the word.
 *
 * The copy is made from the words kept beside the original's reading, never by reading again, and nothing about
 * when or where it was made reaches the file: the original's own creator and dates are kept as they are and the
 * producer is a fixed value, so the same original and the same words make the same bytes on any computer.
 */
import type { PDFPage } from 'pdf-lib';
import type { ScanWord } from '../../shared/types';
import { pageGeometry } from './pdfGeometry';
import type { Matrix } from './pdfpage';
import { EncryptedPdf } from './splitPdf';

/** The producer written into every searchable copy, in place of the library's own with its version. */
export const SEARCHABLE_ENGINE = 'CiteSeal searchable PDF 1';

/** The words the recognizer read on one page (from 1), each with its box as fractions of the picture it read. */
export interface PageWords {
  page: number;
  words: ScanWord[];
  /**
   * Where that picture sits on the page (see `PictureFacts.placement`). The words are laid through it, so they land
   * on the picture's words when the picture is larger than the part of the page that is shown, smaller than the
   * page, or turned. Without it the picture is taken to fill the page as shown.
   */
  picture?: Matrix;
}

/** How a place in the picture, as fractions from its top left, is carried to the page. */
interface Frame {
  at(fx: number, fy: number): { x: number; y: number };
  /** The picture's width and height on the page, in points. */
  across: number;
  up: number;
  /** The direction its lines run in, in degrees counterclockwise, in the page's own coordinates. */
  angle: number;
}

function frameOf(page: PDFPage, picture: Matrix | undefined): Frame {
  if (!picture) {
    const g = pageGeometry(page);
    return { at: g.toPdf, across: g.shownWidth, up: g.shownHeight, angle: g.turn };
  }
  const [a, b, c, d, e, f] = picture;
  return {
    // A picture is drawn into the unit square with its top row at 1.
    at: (fx, fy) => ({ x: a * fx + c * (1 - fy) + e, y: b * fx + d * (1 - fy) + f }),
    across: Math.hypot(a, b),
    up: Math.hypot(c, d),
    angle: b === 0 && a > 0 ? 0 : (Math.atan2(b, a) * 180) / Math.PI,
  };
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
  for (const { page: n, words, picture } of pages) {
    const page = list[n - 1];
    if (!page || words.length === 0) continue;
    const g = frameOf(page, picture);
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
      const width = (w.x1 - w.x0) * g.across;
      const height = (w.y1 - w.y0) * g.up;
      if (!(width > 0) || !(height > 0)) continue;
      const perPt = font.widthOfTextAtSize(text, 1);
      if (!(perPt > 0)) continue;
      // As tall as the box, and stretched or squeezed along the line to be exactly as wide: a word's box is tight to
      // its letters, so text sized to the box's height alone is narrower than the word, and what a reader selects
      // or finds would stop part way through it. The baseline sits a little above the box's bottom, where a word's
      // letters stand, and the text runs the way the picture's lines do.
      const size = height;
      const squeeze = (width / (perPt * size)) * 100;
      if (!Number.isFinite(squeeze) || !(squeeze > 0)) continue;
      page.pushOperators(setCharacterSqueeze(squeeze));
      const at = g.at(w.x0, w.y1 - (0.2 * size) / g.up);
      page.drawText(text, { x: at.x, y: at.y, size, font, rotate: degrees(g.angle) });
    }
    page.pushOperators(setCharacterSqueeze(100), setTextRenderingMode(TextRenderingMode.Fill));
  }
  // What the original says of itself stays: the program that made it and its dates are part of what it is, and the
  // copy is that document with a layer added. Only the producer, the program that wrote this file, is the app.
  doc.setProducer(SEARCHABLE_ENGINE);
  return Buffer.from(await doc.save());
}

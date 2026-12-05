import { describe, expect, it } from 'vitest';
import { PDFDocument, degrees } from 'pdf-lib';
import { addSearchableLayer, SEARCHABLE_ENGINE } from '../src/main/forensics/searchablePdf';
import { EncryptedPdf } from '../src/main/forensics/splitPdf';
import type { ScanWord } from '../src/shared/types';
import { encryptedPdf } from './helpers';

const word = (text: string, x0: number, y0: number, x1: number, y1: number): ScanWord => ({
  text,
  x0,
  y0,
  x1,
  y1,
});

/** A PDF of blank pages, as a scan's pages are before any text is laid over them. */
const blank = async (pages: number, size: [number, number] = [600, 800], turn = 0) => {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = d.addPage(size);
    if (turn) page.setRotation(degrees(turn));
  }
  return Buffer.from(await d.save());
};

/** What a PDF reader extracts from each page of a PDF. */
const readBack = async (bytes: Buffer): Promise<string[]> => {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: false });
  return text;
};

describe('a searchable PDF copy', () => {
  it('lays the words over their pages as invisible text a reader can search and copy', async () => {
    const original = await blank(2);
    const out = await addSearchableLayer(original, [
      { page: 1, words: [word('Hello', 0.1, 0.1, 0.28, 0.14), word('world', 0.3, 0.1, 0.48, 0.14)] },
      { page: 2, words: [word('Second', 0.2, 0.5, 0.4, 0.54)] },
    ]);
    const text = await readBack(out);
    expect(text[0]).toContain('Hello');
    expect(text[0]).toContain('world');
    expect(text[1]).toContain('Second');
    // The text is drawn in rendering mode 3: invisible, but there to be read.
    const { getDocumentProxy, getResolvedPDFJS } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(out));
    const { OPS } = await getResolvedPDFJS();
    const ops = await (await pdf.getPage(1)).getOperatorList();
    const i = ops.fnArray.indexOf(OPS.setTextRenderingMode);
    expect(i).toBeGreaterThan(-1);
    expect(ops.argsArray[i]).toEqual([3]);
    // The original's bytes are not touched.
    expect((await readBack(original)).join('')).toBe('');
  });

  it('makes each word exactly as wide as its box, so a selection covers the whole word', async () => {
    // Boxes far wider and far narrower than the letters at the box's height would be.
    const words = [word('ill', 0.1, 0.1, 0.5, 0.13), word('Wisconsin', 0.1, 0.3, 0.16, 0.34)];
    const out = await addSearchableLayer(await blank(1), [{ page: 1, words }]);
    const { getDocumentProxy } = await import('unpdf');
    const page = await (await getDocumentProxy(new Uint8Array(out))).getPage(1);
    const items = (await page.getTextContent()).items.filter((i) => 'str' in i && i.str.trim() !== '');
    expect(items).toHaveLength(2);
    for (const [i, w] of words.entries()) {
      const item = items[i] as { str: string; width: number; transform: number[] };
      expect(item.str).toBe(w.text);
      expect(item.transform[4]).toBeCloseTo(w.x0 * 600, 1);
      expect(item.width).toBeCloseTo((w.x1 - w.x0) * 600, 1);
    }
  });

  it('makes the same bytes from the same original and the same words, and keeps what the original says of itself', async () => {
    const scanned = new Date('2016-01-11T16:10:43.000Z');
    const d = await PDFDocument.create();
    d.addPage([600, 800]);
    d.setCreator('Xerox Color 560');
    d.setProducer('Xerox Color 560');
    d.setCreationDate(scanned);
    d.setModificationDate(scanned);
    const original = Buffer.from(await d.save());
    const pages = [{ page: 1, words: [word('Same', 0.1, 0.1, 0.3, 0.14)] }];
    const a = await addSearchableLayer(original, pages);
    const b = await addSearchableLayer(original, pages);
    expect(a.equals(b)).toBe(true);
    // The scanner that made it and when stay; only the program that wrote this file is the app.
    const doc = await PDFDocument.load(a, { updateMetadata: false });
    expect(doc.getCreator()).toBe('Xerox Color 560');
    expect(doc.getCreationDate()?.toISOString()).toBe(scanned.toISOString());
    expect(doc.getModificationDate()?.toISOString()).toBe(scanned.toISOString());
    expect(doc.getProducer()).toBe(SEARCHABLE_ENGINE);
  });

  it('lays a word where the picture shows it when the picture is larger than the page as shown', async () => {
    // A scan as scanners write it: the picture fills the paper, and the page shown is cropped inside it.
    const d = await PDFDocument.create();
    const page = d.addPage([629, 805]);
    page.setCropBox(8, 7, 612, 792);
    const original = Buffer.from(await d.save());
    const picture: [number, number, number, number, number, number] = [629, 0, 0, 805, 0, 0];
    const words = [word('Placed', 0.1, 0.2, 0.3, 0.22)];
    const at = async (bytes: Buffer) => {
      const { getDocumentProxy } = await import('unpdf');
      const p = await (await getDocumentProxy(new Uint8Array(bytes))).getPage(1);
      const item = (await p.getTextContent()).items.find((i) => 'str' in i && i.str === 'Placed') as {
        transform: number[];
        width: number;
      };
      return item;
    };
    const through = await at(await addSearchableLayer(original, [{ page: 1, words, picture }]));
    expect(through.transform[4]).toBeCloseTo(0.1 * 629, 1);
    expect(through.width).toBeCloseTo(0.2 * 629, 1);
    // The word's bottom is 0.22 of the picture down from its top; the baseline sits a fifth of its height above.
    expect(through.transform[5]).toBeCloseTo(805 * (1 - 0.22) + 0.2 * 0.02 * 805, 1);
    // Without the picture's place it is taken to fill the page as shown, which here is 8 points to the right.
    const filled = await at(await addSearchableLayer(original, [{ page: 1, words }]));
    expect(filled.transform[4]).toBeCloseTo(8 + 0.1 * 612, 1);
  });

  it('runs the words the way a turned picture runs', async () => {
    // A picture drawn a quarter turn counterclockwise: its lines run up the page.
    const picture: [number, number, number, number, number, number] = [0, 600, -800, 0, 800, 0];
    const d = await PDFDocument.create();
    d.addPage([800, 600]);
    const out = await addSearchableLayer(Buffer.from(await d.save()), [
      { page: 1, words: [word('Turned', 0.1, 0.2, 0.3, 0.25)], picture },
    ]);
    const { getDocumentProxy } = await import('unpdf');
    const p = await (await getDocumentProxy(new Uint8Array(out))).getPage(1);
    const item = (await p.getTextContent()).items.find((i) => 'str' in i && i.str === 'Turned') as {
      transform: number[];
    };
    // The text's own x axis points up the page, and it starts at the word's left edge: 0.1 of the picture's width.
    expect(item.transform[0]).toBeCloseTo(0, 3);
    expect(item.transform[1]).toBeGreaterThan(0);
    expect(item.transform[5]).toBeCloseTo(0.1 * 600, 1);
  });

  it('lays the words on a turned page where the picture shows them', async () => {
    const original = await blank(1, [600, 800], 90);
    const out = await addSearchableLayer(original, [{ page: 1, words: [word('Turned', 0.1, 0.1, 0.3, 0.14)] }]);
    expect((await readBack(out))[0]).toContain('Turned');
  });

  it('leaves out a character the standard font cannot hold, and never fails on it', async () => {
    const original = await blank(1);
    const out = await addSearchableLayer(original, [{ page: 1, words: [word('Café ✓ naïve', 0.1, 0.1, 0.5, 0.14)] }]);
    const text = (await readBack(out))[0];
    expect(text).toContain('Café');
    expect(text).toContain('naïve');
    expect(text).not.toContain('✓');
  });

  it('skips a page the document does not have, and a page with no words', async () => {
    const original = await blank(1);
    const out = await addSearchableLayer(original, [
      { page: 9, words: [word('Nowhere', 0, 0, 1, 1)] },
      { page: 1, words: [] },
    ]);
    expect((await readBack(out))[0].trim()).toBe('');
  });

  it('refuses an encrypted PDF, as the splitter does', async () => {
    await expect(addSearchableLayer(await encryptedPdf(), [])).rejects.toBeInstanceOf(EncryptedPdf);
  });
});

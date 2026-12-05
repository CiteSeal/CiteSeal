import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { pdfPicturePlacements } from '../src/main/extract';
import { encodePng } from '../src/main/forensics/heic';

/** A white picture of the size given, as a scan's page is. */
const picture = (width: number, height: number) =>
  encodePng(width, height, new Uint8Array(width * height * 4).fill(255));

describe('where a scanned page’s picture sits on its page', () => {
  it('gives the matrix the largest picture is drawn with, for each page asked about', async () => {
    const d = await PDFDocument.create();
    // The picture fills the paper, and the page shown is cropped inside it, as scanners often write a scan.
    const whole = d.addPage([629, 805]);
    whole.setCropBox(8, 7, 612, 792);
    whole.drawImage(await d.embedPng(picture(300, 400)), { x: 0, y: 0, width: 629, height: 805 });
    // A picture on part of the page, with a small one beside it that is not the scan.
    const part = d.addPage([600, 800]);
    part.drawImage(await d.embedPng(picture(20, 20)), { x: 10, y: 10, width: 20, height: 20 });
    part.drawImage(await d.embedPng(picture(240, 320)), { x: 50, y: 100, width: 480, height: 640 });
    // No picture at all.
    d.addPage([600, 800]);
    const placed = await pdfPicturePlacements(Buffer.from(await d.save()), [1, 2, 3, 9]);
    expect(placed.get(1)).toEqual([629, 0, 0, 805, 0, 0]);
    expect(placed.get(2)).toEqual([480, 0, 0, 640, 50, 100]);
    expect(placed.has(3)).toBe(false);
    // A page the document does not have is left out, not an error.
    expect(placed.has(9)).toBe(false);
  });
});

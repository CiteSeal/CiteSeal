import type { PDFPage } from 'pdf-lib';

/**
 * Where a place given as fractions of the page as shown, from its top left, sits in the PDF's own
 * coordinates: through the crop box and the page's rotation. Shared by the searchable text layer,
 * the review's drawn marks and its annotations, so all three land in the same place.
 */
export interface PageGeometry {
  /** A fraction of the page as shown as a point in the PDF's user space. */
  toPdf(fx: number, fy: number): { x: number; y: number };
  /** The page's rotation: 0, 90, 180 or 270. */
  turn: number;
  /** The page's size as shown, in PDF points. */
  shownWidth: number;
  shownHeight: number;
}

export function pageGeometry(page: PDFPage): PageGeometry {
  const box = page.getCropBox();
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const toPdf = (fx: number, fy: number) => {
    const [u, v] =
      turn === 90 ? [fy, fx] : turn === 180 ? [1 - fx, fy] : turn === 270 ? [1 - fy, 1 - fx] : [fx, 1 - fy];
    return { x: box.x + u * box.width, y: box.y + v * box.height };
  };
  return {
    toPdf,
    turn,
    shownWidth: turn % 180 === 0 ? box.width : box.height,
    shownHeight: turn % 180 === 0 ? box.height : box.width,
  };
}

/** A box as fractions of the page as shown, as its corners in the PDF's user space. */
export function boxToPdf(
  g: PageGeometry,
  f: { x0: number; y0: number; x1: number; y1: number },
): { x: number; y: number; width: number; height: number } {
  const a = g.toPdf(f.x0, f.y0),
    c = g.toPdf(f.x1, f.y1);
  const x = Math.min(a.x, c.x),
    y = Math.min(a.y, c.y);
  return { x, y, width: Math.abs(c.x - a.x), height: Math.abs(c.y - a.y) };
}

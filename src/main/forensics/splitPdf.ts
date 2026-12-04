/**
 * Cutting pages out of a PDF as a new PDF, the same bytes every time.
 *
 * A part of a volume is a document of its own with its own fingerprint, and a copy of it made on another computer, or
 * made again after the stored one is lost, must hash the same. So nothing about when or where it was made may reach
 * the file: the dates and the producer are fixed values, the document is not stamped with a new modification time,
 * and the title a reviewer gives the part is kept on the record, never written into the PDF, so renaming a part
 * cannot change its bytes.
 */

/** The creator and producer written into every part, in place of the library's own with its version. */
export const SPLIT_ENGINE = 'CiteSeal PDF splitter 1';

/** Thrown when the PDF is encrypted: its pages cannot be copied out faithfully. */
export class EncryptedPdf extends Error {}

/** Whether the bytes begin like a PDF (the header may follow a few stray bytes, as readers allow). */
export const looksLikePdf = (bytes: Buffer): boolean => bytes.subarray(0, 1024).includes('%PDF-');

/** A PDF opened for cutting pages out of it, any number of times. Throws `EncryptedPdf` for an encrypted one. */
export async function openForSplit(bytes: Buffer): Promise<{
  pages: number;
  /** Pages `from` to `to` (from 1, inclusive) as a new PDF. */
  cut(from: number, to: number): Promise<Buffer>;
}> {
  const { PDFDocument, EncryptedPDFError } = await import('pdf-lib');
  let source: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    source = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    if (err instanceof EncryptedPDFError) throw new EncryptedPdf('The PDF is encrypted.', { cause: err });
    throw err;
  }
  const count = source.getPageCount();
  return {
    pages: count,
    async cut(from, to) {
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > count)
        throw new Error(`Pages ${from} to ${to} are not within the document's ${count} pages.`);
      const out = await PDFDocument.create({ updateMetadata: false });
      const copied = await out.copyPages(
        source,
        Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i),
      );
      for (const page of copied) out.addPage(page);
      const fixed = new Date(0);
      out.setCreator(SPLIT_ENGINE);
      out.setProducer(SPLIT_ENGINE);
      out.setCreationDate(fixed);
      out.setModificationDate(fixed);
      return Buffer.from(await out.save({ updateFieldAppearances: false }));
    },
  };
}

/** How many pages the PDF has; throws `EncryptedPdf` for an encrypted one. */
export async function pdfPageCount(bytes: Buffer): Promise<number> {
  return (await openForSplit(bytes)).pages;
}

/** Pages `from` to `to` (from 1, inclusive) of a PDF as a new PDF. */
export async function splitPages(bytes: Buffer, from: number, to: number): Promise<Buffer> {
  return (await openForSplit(bytes)).cut(from, to);
}

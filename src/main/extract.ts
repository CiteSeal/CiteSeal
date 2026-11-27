import path from 'node:path';

export interface ExtractedText {
  /** "page" for paginated formats (PDF); "section" for formats we split ourselves. */
  unit: 'page' | 'section';
  /** pages[0] is page/section 1. */
  pages: string[];
}

export class UnsupportedDocument extends Error {}

const TEXT_EXT = new Set([
  '.txt', '.md', '.csv', '.tsv', '.json', '.xml', '.html', '.htm', '.eml', '.log', '.yaml', '.yml', '.ini', '.sql',
]);
const SECTION_CHARS = 3000;

/** Split text on line boundaries into sections of roughly SECTION_CHARS so citations can point at a small span. */
export function splitSections(text: string): string[] {
  const sections: string[] = [];
  let current = '';
  for (const line of text.split('\n')) {
    if (current.length > 0 && current.length + line.length + 1 > SECTION_CHARS) {
      sections.push(current);
      current = '';
    }
    current += current.length > 0 ? `\n${line}` : line;
    while (current.length > SECTION_CHARS * 2) {
      sections.push(current.slice(0, SECTION_CHARS));
      current = current.slice(SECTION_CHARS);
    }
  }
  if (current.length > 0 || sections.length === 0) sections.push(current);
  return sections;
}

export async function extractPages(bytes: Buffer, fileName: string): Promise<ExtractedText> {
  const ext = path.extname(fileName).toLowerCase();

  if (ext === '.pdf') {
    const { extractText } = await import('unpdf');
    const { text } = await extractText(new Uint8Array(bytes), { mergePages: false });
    return { unit: 'page', pages: text };
  }

  if (ext === '.docx') {
    const mammoth = await import('mammoth');
    const { value } = await mammoth.extractRawText({ buffer: bytes });
    return { unit: 'section', pages: splitSections(value) };
  }

  if (TEXT_EXT.has(ext)) {
    return { unit: 'section', pages: splitSections(bytes.toString('utf8')) };
  }

  throw new UnsupportedDocument(
    `Text extraction is not supported for "${ext || 'files without an extension'}". ` +
      'Supported: PDF, DOCX and plain-text formats. The file was still acquired and hashed.',
  );
}

/** Normalization applied to both sides before checking that a quote appears in a page. */
export function normalizeForMatch(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

export function quoteAppears(pageText: string, quote: string): boolean {
  const q = normalizeForMatch(quote);
  return q.length > 0 && normalizeForMatch(pageText).includes(q);
}

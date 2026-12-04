import type { ExtractedText, TextUnit } from '../extract';

/**
 * Reading a text version's file back into pages: the inverse of what `EvidenceStore.textVersionBytes` writes. It is
 * for versions made by an earlier recognizer or settings, which are their own text: the original reads differently
 * now, and what a finding quoted from such a version must be checked against the words that version holds.
 */

/** What is written after a page whose own text was set aside, in place of a page's "(read by OCR…)": the label shared by writer and reader. */
export const ASIDE_LABEL = "the file's own text, set aside";

const UNITS = 'page|section|frame|sheet|message';
const PAGE_MARK = new RegExp(
  `^--- (${UNITS}) (\\d+)(?: at (\\d+(?:\\.\\d+)?) seconds)? \\((?:read by OCR, confidence (\\d+)%|text taken from the file)\\) ---$`,
);
const ASIDE_MARK = new RegExp(`^--- (${UNITS}) (\\d+): ${ASIDE_LABEL} \\((.*)\\) ---$`);

/**
 * The pages of a text version, or null when the file does not read as one. Pages are found by their marker lines in
 * order (1, 2, 3, …), each after a blank line, so a page that happens to hold a line like a marker is not mistaken for
 * the next. The unit, the OCR confidences, a video frame's time (to a tenth of a second) and the text set aside with its
 * reasons are read back.
 */
export function parseTextVersion(file: string): ExtractedText | null {
  const lines = file.split('\n');
  type Section = { n: number; aside: boolean; from: number; mark: string[] };
  const sections: Section[] = [];
  let expect = 1;
  for (let i = 0; i < lines.length; i++) {
    const blankBefore = i > 0 && lines[i - 1] === '';
    if (!blankBefore) continue;
    const page = PAGE_MARK.exec(lines[i]);
    if (page && Number(page[2]) === expect) {
      sections.push({ n: expect, aside: false, from: i, mark: page });
      expect += 1;
      continue;
    }
    const aside = ASIDE_MARK.exec(lines[i]);
    const last = sections[sections.length - 1];
    if (aside && last && Number(aside[2]) === last.n && !last.aside)
      sections.push({ n: last.n, aside: true, from: i, mark: aside });
  }
  if (sections.length === 0 || sections[0].n !== 1) return null;

  // What lies between one marker and the next, less the one blank line that separates them (or the file's last line break).
  const content = (at: number) => {
    const end = at + 1 < sections.length ? sections[at + 1].from : lines.length;
    return lines
      .slice(sections[at].from + 1, end)
      .slice(0, -1)
      .join('\n');
  };

  const pages: string[] = [];
  const ocr: Record<number, number> = {};
  const own: Record<number, { text: string; reasons: string[] }> = {};
  const times: number[] = [];
  sections.forEach((section, at) => {
    if (!section.aside) {
      pages.push(content(at));
      if (section.mark[4] !== undefined) ocr[section.n] = Number(section.mark[4]);
      if (section.mark[3] !== undefined) times.push(Number(section.mark[3]));
    } else {
      own[section.n] = { text: content(at), reasons: section.mark[3] ? section.mark[3].split('; ') : [] };
    }
  });
  return {
    unit: sections[0].mark[1] as TextUnit,
    pages,
    ...(Object.keys(ocr).length > 0 ? { ocr } : {}),
    ...(Object.keys(own).length > 0 ? { own } : {}),
    ...(times.length === pages.length ? { times } : {}),
  };
}

/**
 * Citations in a document the assistant saves. The assistant writes each one as
 * `[[ev_… p.6 "exact words"]]` (or `[[ev_… p.6]]` to point at a page without quoting it). When the
 * document is saved, every quotation is checked word for word against that page's stored text, the way
 * a finding's are, and each citation is written out as readable Markdown with a link the app opens:
 *
 *   “exact words” ([P316.pdf, p. 6](citeseal:ev_…/6 "Quotation checked word for word"))
 *
 * Anywhere else (another Markdown viewer, a text editor) it still reads as the words, the document and
 * the page. A note at the end of the saved file says what was checked.
 */

/** `[[ev_… p.6 "words"]]`, as the assistant writes it. The quote may not run past the closing brackets. */
const WRITTEN =
  /\[\[\s*(ev_[A-Za-z0-9_-]+)[\s,]+(?:pp?|pg|page|s|sec|section|f|frame)?\.?\s*(\d+)\s*(?:[,:]?\s*["“]((?:(?!\]\])[^])*?)["”])?\s*\]\]/gi;

/** Anything that starts like a citation: one left over once the well-formed ones are taken out is malformed. */
const STARTED = /\[\[\s*ev_[^\n]{0,80}/g;

/** A citation as it is in the saved file: a Markdown link to `citeseal:<evidence id>/<page>`. */
const SAVED = /\[([^\]\n]*)\]\(citeseal:(ev_[A-Za-z0-9_-]+)\/(\d+)(?: "([^"\n]*)")?\)/g;

/** The link title that marks a quotation as checked. */
export const CHECKED_TITLE = 'Quotation checked word for word';

export interface WrittenCitation {
  /** Where it starts in the Markdown, and on which line (from 1). */
  at: number;
  line: number;
  raw: string;
  evidenceId: string;
  page: number;
  /** The quoted words, or null for a link to a page with no quotation. */
  quote: string | null;
}

const lineAt = (text: string, at: number) => text.slice(0, at).split('\n').length;

/** The citations written in a document, in order, and anything that looks like one but is not in the form. */
export function findCitations(markdown: string): {
  citations: WrittenCitation[];
  malformed: { line: number; raw: string }[];
} {
  const citations = [...markdown.matchAll(WRITTEN)].map((m) => ({
    at: m.index,
    line: lineAt(markdown, m.index),
    raw: m[0],
    evidenceId: m[1],
    page: Number(m[2]),
    quote: m[3] === undefined ? null : m[3],
  }));
  const rest = markdown.replace(WRITTEN, (m) => ' '.repeat(m.length));
  const malformed = [...rest.matchAll(STARTED)].map((m) => ({ line: lineAt(rest, m.index), raw: m[0].trim() }));
  return { citations, malformed };
}

/** What a page is called in a citation: "p. 6", "section 3", "frame 12". */
export const unitLabel = (unit: string, page: number) => (unit === 'page' ? `p. ${page}` : `${unit} ${page}`);

/** Words put into Markdown as they are: nothing in them formats the text or breaks a table. */
const escapeWords = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]<>|~]/g, '\\$&');
const escapeLabel = (text: string) => text.replace(/[[\]\n\\]/g, ' ').trim();

/**
 * The document as it is saved: each citation written out as readable Markdown with its link, and a
 * note at the end saying what was checked. `name` gives the document's name and what its pages are
 * called, for each citation; every citation must have been checked before this is called.
 */
export function savedMarkdown(
  markdown: string,
  name: (evidenceId: string) => { name: string; unit: string },
): { markdown: string; quotations: number; pageLinks: number } {
  let quotations = 0;
  let pageLinks = 0;
  const body = markdown.replace(WRITTEN, (_m, id: string, page: string, quote: string | undefined) => {
    const doc = name(id);
    const label = `${escapeLabel(doc.name)}, ${unitLabel(doc.unit, Number(page))}`;
    if (quote === undefined) {
      pageLinks++;
      return `[${label}](citeseal:${id}/${Number(page)})`;
    }
    quotations++;
    return `“${escapeWords(quote)}” ([${label}](citeseal:${id}/${Number(page)} "${CHECKED_TITLE}"))`;
  });
  return {
    markdown: `${body.replace(/\s*$/, '')}\n\n---\n\n${checkedNote(quotations, pageLinks)}\n`,
    quotations,
    pageLinks,
  };
}

/** The note at the end of a saved document, saying what CiteSeal checked when it was saved. */
export function checkedNote(quotations: number, pageLinks: number): string {
  const links =
    pageLinks === 0
      ? ''
      : pageLinks === 1
        ? ' One link to a page has no quotation: it shows where to look, and what is said about that page was not checked.'
        : ` ${pageLinks} links to a page have no quotation: they show where to look, and what is said about those pages was not checked.`;
  if (quotations === 0)
    return `*Checked by CiteSeal when this document was saved: it has no quotation linked to a document and page, so nothing in it was checked against the documents.${links} It is the assistant's own writing.*`;
  return (
    `*Checked by CiteSeal when this document was saved: ${quotations === 1 ? 'the one quotation' : `each of the ${quotations} quotations`} ` +
    `followed by a linked document and page was found word for word on that page of the document as acquired.${links} ` +
    "Everything else is the assistant's own writing.*"
  );
}

export interface SavedCitation {
  label: string;
  evidenceId: string;
  page: number;
  checked: boolean;
}

/** The citations in a saved document: what each link says, where it points, and whether its quotation was checked. */
export const savedCitations = (markdown: string): SavedCitation[] =>
  [...markdown.matchAll(SAVED)].map((m) => ({
    label: m[1],
    evidenceId: m[2],
    page: Number(m[3]),
    checked: m[4] === CHECKED_TITLE,
  }));

/** The saved document with each citation's link rewritten by `link`, for showing it where `citeseal:` cannot be followed. */
export const rewriteCitations = (markdown: string, link: (c: SavedCitation) => string): string =>
  markdown.replace(SAVED, (_m, label: string, evidenceId: string, page: string, title?: string) =>
    link({ label, evidenceId, page: Number(page), checked: title === CHECKED_TITLE }),
  );

/** A citation link the app's document screen follows: `#cite:<evidence id>:<page>`. */
export const APP_CITE = /^#cite:(ev_[A-Za-z0-9_-]+):(\d+)$/;
export const appCitations = (markdown: string): string =>
  rewriteCitations(
    markdown,
    (c) => `[${c.label}](#cite:${c.evidenceId}:${c.page}${c.checked ? ` "${CHECKED_TITLE}"` : ''})`,
  );

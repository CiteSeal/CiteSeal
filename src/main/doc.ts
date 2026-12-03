import { compoundStreams } from './cfb';
import { openEncryptedWord } from './offcrypto';

/**
 * Word 97–2003 documents (.doc): a compound file whose "WordDocument" stream holds the text and whose table stream
 * ("0Table" or "1Table") says where it is. Read, as Word shows it, into plain text the assistant can quote:
 *
 * - the main text, then under headings of their own the footnotes, endnotes, headers and footers, text boxes, and
 *   the comments, each with its author and the words just before the place it is attached to;
 * - fields as their results (a date field reads as the date), not their codes;
 * - tracked changes as Word keeps them: deleted text is still in the file, so it is never run in with the rest but
 *   shown as ⟦deleted: …⟧, and inserted text as ⟦inserted: …⟧; text formatted as hidden as ⟦hidden: …⟧.
 *
 * A document saved with a password to open has its streams encrypted; they are read from the first of `passwords`
 * that opens it.
 *
 * Written from Microsoft's published specification ([MS-DOC]). Every offset and length is checked before it is used:
 * a malformed or hostile file stops with an error, never a read past its end.
 */

class Damaged extends Error {
  constructor(what: string) {
    super(`This .doc file is damaged or not a Word document (${what}).`);
  }
}

const LOCKED =
  'This .doc document is protected with a password, so its text cannot be read. ' +
  'Enter its password on the document screen to read it.';

/** Windows-1252 for the bytes 0x80–0x9F, where it differs from Latin-1: how Word stores "compressed" text. */
const CP1252: Record<number, string> = {
  0x80: '€',
  0x82: '‚',
  0x83: 'ƒ',
  0x84: '„',
  0x85: '…',
  0x86: '†',
  0x87: '‡',
  0x88: 'ˆ',
  0x89: '‰',
  0x8a: 'Š',
  0x8b: '‹',
  0x8c: 'Œ',
  0x8e: 'Ž',
  0x91: '‘',
  0x92: '’',
  0x93: '“',
  0x94: '”',
  0x95: '•',
  0x96: '–',
  0x97: '—',
  0x98: '˜',
  0x99: '™',
  0x9a: 'š',
  0x9b: '›',
  0x9c: 'œ',
  0x9e: 'ž',
  0x9f: 'Ÿ',
};

/**
 * Where a stretch of tracked change or hidden text starts and ends while the text is put together (private-use
 * characters no document text uses); replaced at the end.
 */
/** The nth of the private-use characters, U+E000 onward. */
const PU = (n: number) => String.fromCharCode(0xe000 + n);
const MARKS = {
  del: { start: PU(0), end: PU(1), label: 'deleted' },
  ins: { start: PU(2), end: PU(3), label: 'inserted' },
  hidden: { start: PU(4), end: PU(5), label: 'hidden' },
} as const;
type Mark = keyof typeof MARKS;

interface Piece {
  cpStart: number;
  cpEnd: number;
  /** Where its first character is in the WordDocument stream. */
  fc: number;
  /** One byte a character (Windows-1252) rather than two (UTF-16). */
  compressed: boolean;
}

/** A stretch of the WordDocument stream marked as a tracked deletion or insertion, or as hidden. */
interface Revision {
  start: number;
  end: number;
  del: boolean;
  ins: boolean;
  hidden: boolean;
}

const u16 = (b: Buffer, at: number) => {
  if (at + 2 > b.length) throw new Damaged('a value past the end');
  return b.readUInt16LE(at);
};
const u32 = (b: Buffer, at: number) => {
  if (at + 4 > b.length) throw new Damaged('a value past the end');
  return b.readUInt32LE(at);
};
const slice = (b: Buffer, at: number, len: number) => {
  if (at + len > b.length) throw new Damaged('a table past the end');
  return b.subarray(at, at + len);
};

/** The pieces of text, from the piece table in the Clx. */
function pieces(clx: Buffer): Piece[] {
  let pos = 0;
  // Formatting kept with the pieces (Prc) comes first and is skipped.
  while (pos < clx.length && clx[pos] === 0x01) pos += 3 + u16(clx, pos + 1);
  if (clx[pos] !== 0x02) throw new Damaged('no piece table');
  const plc = slice(clx, pos + 5, u32(clx, pos + 1));
  const n = (plc.length - 4) / 12;
  if (!Number.isInteger(n) || n < 1) throw new Damaged('a piece table of the wrong size');
  const out: Piece[] = [];
  for (let i = 0; i < n; i++) {
    const raw = u32(plc, (n + 1) * 4 + i * 8 + 2);
    const compressed = (raw & 0x40000000) !== 0;
    out.push({
      cpStart: u32(plc, i * 4),
      cpEnd: u32(plc, (i + 1) * 4),
      fc: compressed ? (raw & 0x3fffffff) / 2 : raw,
      compressed,
    });
  }
  return out;
}

/** Character formatting that marks text as deleted or inserted with changes tracked, or hidden, from the CHPX pages. */
function revisions(word: Buffer, plcBte: Buffer): Revision[] {
  const n = (plcBte.length - 4) / 8;
  if (!Number.isInteger(n) || n < 0) return [];
  const out: Revision[] = [];
  for (let i = 0; i < n; i++) {
    const pn = u32(plcBte, (n + 1) * 4 + i * 4) & 0x3fffff;
    if ((pn + 1) * 512 > word.length) continue;
    const page = word.subarray(pn * 512, (pn + 1) * 512);
    const crun = page[511];
    if (4 * (crun + 1) + crun > 511) continue;
    for (let r = 0; r < crun; r++) {
      const b = page[4 * (crun + 1) + r];
      if (b === 0) continue;
      const cb = page[b * 2];
      const grpprl = page.subarray(b * 2 + 1, Math.min(511, b * 2 + 1 + cb));
      let del = false;
      let ins = false;
      let hidden = false;
      for (let p = 0; p + 2 <= grpprl.length;) {
        const sprm = grpprl.readUInt16LE(p);
        p += 2;
        const size = [1, 1, 2, 4, 2, 2, -1, 3][sprm >> 13];
        const len = size < 0 ? (grpprl[p] ?? 0) + 1 : size;
        const op = grpprl[size < 0 ? p + 1 : p] ?? 0;
        if (sprm === 0x0800) del = (op & 1) === 1;
        if (sprm === 0x0801) ins = (op & 1) === 1;
        if (sprm === 0x083c) hidden = (op & 1) === 1;
        p += len;
      }
      if (del || ins || hidden)
        out.push({ start: page.readUInt32LE(r * 4), end: page.readUInt32LE((r + 1) * 4), del, ins, hidden });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Word's own characters turned into text as it reads: fields as their results, tables as tab-separated rows. */
function asRead(raw: string): string {
  // Fields: \x13 code \x14 result \x15, nested. Only results (and text outside fields) are kept.
  let kept = '';
  const stack: ('code' | 'result')[] = [];
  for (const ch of raw) {
    if (ch === '\x13') stack.push('code');
    else if (ch === '\x14') {
      if (stack.length) stack[stack.length - 1] = 'result';
    } else if (ch === '\x15') stack.pop();
    // Where a tracked change starts or ends is kept even inside a field's code, so every one that opens closes.
    else if (stack.every((s) => s === 'result') || (ch >= PU(0) && ch <= PU(5))) kept += ch;
  }
  return kept
    .replace(/\x07\x07/g, '\n') // the end of a cell, then the end of its row
    .replace(/\x07/g, '\t') // the end of a cell
    .replace(/[\r\x0b\x0c\x0e]/g, '\n') // paragraph, line, page and column breaks
    .replace(/\x1e/g, '-') // non-breaking hyphen
    .replace(/\u00a0/g, ' ')
    .replace(/[\x00-\x08\x0f-\x1f]/g, '') // pictures, note and comment marks, optional hyphens
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
}

/** Tracked changes and hidden text written out for a reader, and empty ones dropped. */
const marked = (text: string) =>
  Object.values(MARKS)
    .reduce(
      (t, m) =>
        t.replace(new RegExp(`${m.start}([^${m.end}]*)${m.end}`, 'g'), (_m, inner: string) =>
          inner.trim() ? `⟦${m.label}: ${inner}⟧` : '',
        ),
      text,
    )
    .replace(new RegExp(`[${PU(0)}-${PU(5)}]`, 'g'), '');

export function readDoc(bytes: Buffer, passwords: readonly string[] = []): string {
  let streams = compoundStreams(bytes, (what) => new Damaged(what));
  const head = streams.get('WordDocument');
  if (!head) throw new Damaged('no WordDocument stream');
  if (u16(head, 0) !== 0xa5ec) throw new Damaged('no Word header');
  const nFib = u16(head, 2);
  if (nFib < 0x00c0)
    throw new Error(
      'This is a Word 6.0/95 document or older, a format the app does not read. Save it as .docx to read it.',
    );
  const flags = u16(head, 0x0a);
  // fEncrypted: the streams are encrypted, and the header in the clear before them says how.
  if (flags & 0x0100) streams = openEncryptedWord(streams, passwords, LOCKED);
  const word = streams.get('WordDocument')!;
  const table = streams.get(flags & 0x0200 ? '1Table' : '0Table');
  if (!table) throw new Damaged('no table stream');

  // The FIB: counts of characters in each part of the document (FibRgLw97), then where its tables are (FibRgFcLcb).
  let at = 32;
  at += 2 + u16(word, at) * 2;
  const cslw = u16(word, at);
  const lw = at + 2;
  at = lw + cslw * 4;
  const cbRgFcLcb = u16(word, at);
  const blob = at + 2;
  const count = (i: number) => (i < cslw ? u32(word, lw + i * 4) : 0);
  const tableAt = (i: number): Buffer => {
    if (i >= cbRgFcLcb) return Buffer.alloc(0);
    const lcb = u32(word, blob + i * 8 + 4);
    return lcb ? slice(table, u32(word, blob + i * 8), lcb) : Buffer.alloc(0);
  };
  const [ccpText, ccpFtn, ccpHdd, ccpMcr, ccpAtn, ccpEdn, ccpTxbx, ccpHdrTxbx] = [3, 4, 5, 6, 7, 8, 9, 10].map(count);

  const all = pieces(tableAt(33));
  const marks = revisions(word, tableAt(12));
  const found = new Set<Mark>();

  /** The characters from cpStart to cpEnd, with where tracked changes start and end. */
  const range = (cpStart: number, cpEnd: number): string => {
    let out = '';
    let state: Mark | null = null;
    const enter = (next: Mark | null) => {
      if (next === state) return;
      if (state) out += MARKS[state].end;
      if (next) {
        out += MARKS[next].start;
        found.add(next);
      }
      state = next;
    };
    for (const p of all) {
      const s = Math.max(cpStart, p.cpStart);
      const e = Math.min(cpEnd, p.cpEnd);
      if (s >= e) continue;
      const width = p.compressed ? 1 : 2;
      const from = p.fc + (s - p.cpStart) * width;
      const bytes = slice(word, from, (e - s) * width);
      let r = 0;
      for (let k = 0; k < e - s; k++) {
        const fc = from + k * width;
        while (r < marks.length && marks[r].end <= fc) r++;
        const m = r < marks.length && marks[r].start <= fc ? marks[r] : null;
        enter(m?.del ? 'del' : m?.ins ? 'ins' : m?.hidden ? 'hidden' : null);
        if (p.compressed) {
          const c = bytes[k];
          out += CP1252[c] ?? String.fromCharCode(c);
        } else out += String.fromCharCode(bytes.readUInt16LE(k * 2));
      }
      // The next piece may lie anywhere in the stream: look for its marks from the start.
      enter(null);
    }
    enter(null);
    return out;
  };
  const part = (start: number, len: number) => (len > 0 ? marked(asRead(range(start, start + len))).trim() : '');

  let cp = 0;
  const next = (len: number) => {
    const start = cp;
    cp += len;
    return start;
  };
  const main = part(next(ccpText), ccpText);
  const footnotes = part(next(ccpFtn), ccpFtn);
  const headers = part(next(ccpHdd), ccpHdd);
  next(ccpMcr);
  const atnStart = next(ccpAtn);
  const endnotes = part(next(ccpEdn), ccpEdn);
  const boxes = [part(next(ccpTxbx), ccpTxbx), part(next(ccpHdrTxbx), ccpHdrTxbx)].filter(Boolean).join('\n\n');

  // Comments: where each is attached in the main text and who wrote it (PlcfandRef), its text (PlcfandTxt), and
  // the names of those who comment (GrpXstAtnOwners).
  const comments: string[] = [];
  if (ccpAtn > 0) {
    const authors: string[] = [];
    const owners = tableAt(36);
    for (let p = 0; p + 2 <= owners.length;) {
      const cch = owners.readUInt16LE(p);
      authors.push(slice(owners, p + 2, cch * 2).toString('utf16le'));
      p += 2 + cch * 2;
    }
    const refs = tableAt(4);
    const txt = tableAt(5);
    const n = Math.max(0, (refs.length - 4) / 34);
    const ends = txt.length / 4;
    for (let i = 0; Number.isInteger(n) && i < n && i + 1 < ends; i++) {
      const ref = u32(refs, i * 4);
      const atrd = (n + 1) * 4 + i * 30;
      const initials = slice(refs, atrd + 2, Math.min(9, u16(refs, atrd)) * 2).toString('utf16le');
      const author = authors[u16(refs, atrd + 20)] ?? initials;
      const text = part(atnStart + u32(txt, i * 4), u32(txt, (i + 1) * 4) - u32(txt, i * 4)).replace(/\s+/g, ' ');
      const before = marked(asRead(range(Math.max(0, ref - 200), Math.min(ref, ccpText))))
        .replace(/\s+/g, ' ')
        .trim()
        .split(' ')
        .slice(-8)
        .join(' ');
      if (text) comments.push(`${author || 'Someone'}${before ? `, after “…${before}”` : ''}: ${text}`);
    }
  }

  const parts = [
    found.size
      ? `This document has ${[
          found.has('del') || found.has('ins') ? 'tracked changes' : '',
          found.has('hidden') ? 'hidden text' : '',
        ]
          .filter(Boolean)
          .join(' and ')}. ${(['del', 'ins', 'hidden'] as const)
          .filter((k) => found.has(k))
          .map((k) => `⟦${MARKS[k].label}: …⟧`)
          .join(', ')} mark text the file keeps that Word does not show as ordinary text.\n`
      : '',
    main,
    footnotes ? `\n--- Footnotes ---\n${footnotes}` : '',
    endnotes ? `\n--- Endnotes ---\n${endnotes}` : '',
    headers ? `\n--- Headers and footers ---\n${headers}` : '',
    boxes ? `\n--- Text boxes ---\n${boxes}` : '',
    comments.length ? `\n--- Comments ---\n${comments.join('\n')}` : '',
  ].filter(Boolean);
  return parts.join('\n');
}

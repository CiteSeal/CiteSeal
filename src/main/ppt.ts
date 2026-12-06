import { compoundStreams, damagedFile, type OfficeFile } from './cfb';

/**
 * PowerPoint 97–2003 presentations (.ppt, .pps) read from their compound file ([MS-PPT]), a slide to a unit, in the
 * order of the slide show:
 *
 * - the words of the slide's placeholders (title, body), which the file keeps in the document's list of slide text;
 * - then the words of its other text boxes, kept in the slide's own drawing;
 * - then its speaker notes, under a heading of their own.
 *
 * The file is a stream of records; the current version of each slide is found through the persist directory, newest
 * edit first. Every length and offset is checked before it is used, and every chain for loops, so a damaged or hostile
 * file stops with the error `damaged` makes. A presentation saved with a password to open cannot be read: its
 * encryption is not one the app opens, so it says to save it as .pptx.
 * Comments and the text of charts are not read.
 */

const damaged = damagedFile('.ppt', 'a PowerPoint presentation');
const locked = () =>
  new Error(
    'This .ppt presentation is protected with a password, and the app does not open encrypted PowerPoint 97–2003 files. Save it as .pptx in PowerPoint (with its password if you like) to read it.',
  );

const RT = {
  document: 0x03e8,
  slide: 0x03ee,
  slideAtom: 0x03ef,
  notes: 0x03f0,
  slidePersistAtom: 0x03f3,
  slideListWithText: 0x0ff0,
  textCharsAtom: 0x0fa0,
  textBytesAtom: 0x0fa8,
  textHeaderAtom: 0x0f9f,
  userEditAtom: 0x0ff5,
  persistDirectoryAtom: 0x1772,
  currentUserAtom: 0x0ff6,
  cryptSession: 0x2f14,
} as const;
/** The header token of a presentation that is not encrypted, and of one that is. */
const PLAIN = 0xe391c05f;
const ENCRYPTED = 0xf3d1c4df;
/** Text headers of kinds that are not on the slide itself: notes and the like ([MS-PPT] TextTypeEnum). */
const NOTES_TEXT = 2;

interface Rec {
  type: number;
  instance: number;
  /** Where its body starts and ends in the stream. */
  start: number;
  end: number;
  container: boolean;
}

/** The record at `at`, checked to lie within `limit`. */
function recordAt(buf: Buffer, at: number, limit = buf.length): Rec {
  if (at < 0 || at + 8 > limit) throw damaged('a record past the end');
  const verInstance = buf.readUInt16LE(at);
  const len = buf.readUInt32LE(at + 4);
  if (at + 8 + len > limit) throw damaged('a record longer than what holds it');
  return {
    type: buf.readUInt16LE(at + 2),
    instance: verInstance >> 4,
    start: at + 8,
    end: at + 8 + len,
    container: (verInstance & 0x0f) === 0x0f,
  };
}

/** The records directly inside a container. */
function children(buf: Buffer, parent: Rec): Rec[] {
  const out: Rec[] = [];
  for (let at = parent.start; at < parent.end;) {
    const r = recordAt(buf, at, parent.end);
    out.push(r);
    at = r.end;
  }
  return out;
}

/** Every record inside a container, at any depth, in the order of the file. */
function* within(buf: Buffer, parent: Rec, depth = 0): Generator<Rec> {
  if (depth > 32) throw damaged('records nested too deep');
  for (const r of children(buf, parent)) {
    yield r;
    if (r.container) yield* within(buf, r, depth + 1);
  }
}

/** A text atom's words, its paragraph and line breaks written as new lines. */
function atomText(buf: Buffer, r: Rec): string {
  const body = buf.subarray(r.start, r.end);
  const raw =
    r.type === RT.textCharsAtom
      ? body.subarray(0, body.length - (body.length % 2)).toString('utf16le')
      : body.toString('latin1');
  return raw
    .replace(/[\r\v]/g, '\n')
    .replace(/\u0000/g, '')
    .trim();
}

/** Where each object's current version is, by its persist id: the newest edit's directory first, then older ones. */
function persistDirectory(stream: Buffer, firstEdit: number): Map<number, number> {
  const offsets = new Map<number, number>();
  const seen = new Set<number>();
  let edit = firstEdit;
  let docRef = -1;
  while (edit !== 0 || seen.size === 0) {
    if (seen.has(edit)) throw damaged('a loop in the edits');
    seen.add(edit);
    const user = recordAt(stream, edit);
    if (user.type !== RT.userEditAtom || user.end - user.start < 28) throw damaged('no edit where one should be');
    // UserEditAtom: lastSlideIdRef, the version, offsetLastEdit (+8), offsetPersistDirectory (+12), docPersistIdRef (+16).
    if (docRef < 0) docRef = stream.readUInt32LE(user.start + 16);
    const dir = recordAt(stream, stream.readUInt32LE(user.start + 12));
    if (dir.type !== RT.persistDirectoryAtom) throw damaged('no persist directory');
    for (let at = dir.start; at + 4 <= dir.end;) {
      const entry = stream.readUInt32LE(at);
      const id = entry & 0xfffff;
      const count = entry >>> 20;
      at += 4;
      for (let i = 0; i < count && at + 4 <= dir.end; i++, at += 4)
        if (!offsets.has(id + i)) offsets.set(id + i, stream.readUInt32LE(at));
    }
    edit = stream.readUInt32LE(user.start + 8);
    if (seen.size > 10_000) throw damaged('too many edits');
  }
  offsets.set(-1, docRef);
  return offsets;
}

export function readPpt(file: OfficeFile): string[] {
  const streams = Buffer.isBuffer(file) ? compoundStreams(file, damaged) : file;
  const stream = streams.get('PowerPoint Document');
  if (!stream)
    throw new Error(
      'This is a PowerPoint 95 presentation or older, a format the app does not read. Save it as .pptx to read it.',
    );
  const current = streams.get('Current User');
  if (!current || current.length < 20) throw damaged('no current user');
  const token = current.readUInt32LE(12);
  if (token === ENCRYPTED || streams.has('EncryptedSummary')) throw locked();
  if (token !== PLAIN) throw damaged('an unknown header token');

  const persist = persistDirectory(stream, current.readUInt32LE(16));
  const recordOf = (persistId: number, type: number): Rec | null => {
    const at = persist.get(persistId);
    if (at === undefined) return null;
    const r = recordAt(stream, at);
    return r.type === type ? r : null;
  };
  const doc = recordOf(persist.get(-1)!, RT.document);
  if (!doc) throw damaged('no document');
  for (const r of children(stream, doc)) if (r.type === RT.cryptSession) throw locked();

  /** The placeholder text of each slide or notes page, by its persist id, from the document's lists of slide text. */
  const listed = new Map<number, string[]>();
  const order: number[] = [];
  for (const list of children(stream, doc).filter((r) => r.type === RT.slideListWithText)) {
    let owner: number | null = null;
    let notesText = false;
    for (const r of children(stream, list)) {
      if (r.type === RT.slidePersistAtom && r.end - r.start >= 4) {
        owner = stream.readUInt32LE(r.start);
        if (list.instance === 0) order.push(owner);
        listed.set(owner, []);
      } else if (r.type === RT.textHeaderAtom && r.end - r.start >= 4) {
        notesText = stream.readUInt32LE(r.start) === NOTES_TEXT;
      } else if (owner !== null && (r.type === RT.textCharsAtom || r.type === RT.textBytesAtom)) {
        const text = atomText(stream, r);
        if (text && !(list.instance === 0 && notesText)) listed.get(owner)!.push(text);
      }
    }
  }

  /** The words of the text boxes in a slide's or notes page's own drawing. */
  const drawn = (container: Rec): string[] => {
    const out: string[] = [];
    for (const r of within(stream, container))
      if (r.type === RT.textCharsAtom || r.type === RT.textBytesAtom) {
        const text = atomText(stream, r);
        if (text) out.push(text);
      }
    return out;
  };

  const slides = order.map((id) => {
    const words = [...(listed.get(id) ?? [])];
    const slide = recordOf(id, RT.slide);
    let notes: string[] = [];
    if (slide) {
      for (const text of drawn(slide)) if (!words.includes(text)) words.push(text);
      const atom = children(stream, slide).find((r) => r.type === RT.slideAtom);
      const notesId = atom && atom.end - atom.start >= 20 ? stream.readUInt32LE(atom.start + 16) : 0;
      if (notesId) {
        notes = [...(listed.get(notesId) ?? [])];
        const page = recordOf(notesId, RT.notes);
        if (page) for (const text of drawn(page)) if (!notes.includes(text)) notes.push(text);
        // A notes page's drawing also holds the slide's picture and its number: only words are kept.
        notes = notes.filter((t) => !/^\*?\d*$/.test(t));
      }
    }
    return [words.join('\n\n'), notes.length ? `--- Speaker notes ---\n${notes.join('\n\n')}` : '']
      .filter(Boolean)
      .join('\n\n');
  });
  if (slides.length === 0) throw new Error('This presentation has no slides.');
  return slides;
}

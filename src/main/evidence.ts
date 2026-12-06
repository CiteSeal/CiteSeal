import { transcriptPages } from './forensics/transcribe';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import type {
  CloudEntry,
  EvidenceRecord,
  OcrJob,
  PageTable,
  PartProposer,
  ScanWord,
  Source,
  TableDismissal,
} from '../shared/types';
import type { AuditLog } from './audit';
import type { Connector } from './connectors/types';
import {
  type AcquisitionLimits,
  acquisitionRoute,
  CloudApiError,
  DEFAULT_LIMITS,
  refusalText,
  sizeText,
} from './connectors/types';
import {
  type ExtractedText,
  type ExtractOptions,
  extractPages,
  IMAGE_EXT,
  type PageRead,
  passwordOpens,
  type ReadPages,
  UnsupportedDocument,
  pdfPicturePlacements,
} from './extract';
import { isOutlookDataFile } from './email/read';
import type { PstLimits, PstListedAttachment, PstLocator } from './email/pst';
import { HEIC_ENGINE, HEIF_EXT, heicToPng, isHeic } from './forensics/heic';
import { type PageLayout, tagPages } from './forensics/layout';
import { isExportPage } from './forensics/parts';
import { bodyWithoutTables } from './forensics/readpage';
import { matchTables, tableMarkdown } from './forensics/tables';
import { EncryptedPdf, looksLikePdf, openForSplit, SPLIT_ENGINE, splitPages } from './forensics/splitPdf';
import { addSearchableLayer, type PageWords } from './forensics/searchablePdf';
import { ASIDE_LABEL, parseTextVersion } from './forensics/textversion';
import type { VideoOpener } from './forensics/video';
import type { Store } from './store';
import { ARCHIVE_EXT, entryName, type ListedEntry, unpackByPath, ZIP_ENGINE } from './forensics/zip';
import { isArchiveEntry, partsOfFile, standsAlone } from '../shared/parts';
import { pageRange } from '../shared/text';
import { clock } from '../shared/time';
import { atomicWrite, newId, now, readJson, sha256Hex } from './util';

/** The reader that unpacks attachments, as the audit log and the records name it. */
export const EMAIL_ENGINE = 'CiteSeal email reader 1';
type EmailRecordRef = Pick<EvidenceRecord, 'id'>;

/** Which attachment "m.a" is in an email file: the m-th message's a-th attachment, from 0. */
async function unpackAttachment(
  email: EvidenceRecord,
  bytes: Buffer,
  part: string,
): Promise<{ name: string; contentType: string; data: Buffer }> {
  const { emailMessages } = await import('./email/read');
  const [m, a] = part.split('.').map(Number);
  const ext = path.extname(email.name).toLowerCase();
  const found = emailMessages(bytes, ext)[m]?.attachments[a];
  if (!found) throw new Error(`"${email.name}" has no attachment ${part}.`);
  if (found.message && found.data.length === 0)
    throw new Error(`"${found.name}" is an Outlook item attached whole, which the app cannot unpack.`);
  return found;
}

/**
 * What reading an Outlook data file lists beside its text, kept beside its copy: each message's attachments, and where
 * each message is in the file, so that an attachment is found and unpacked without reading the file again.
 */
interface MailboxListing {
  v: 1;
  attachments: PstListedAttachment[][];
  at: PstLocator[];
}

export class IntegrityError extends Error {}

/**
 * A record too large to read into memory was asked for as a Buffer (`readVerified`). Code that reads such a file works
 * from the file on disk, through `EvidenceStore.verifiedPath`.
 */
export class TooLargeForMemory extends Error {}

/** Why a file too large for memory cannot be read whole, in words a person can act on. */
const tooLargeText = (name: string, size: number, limit: number) =>
  `"${name}" is ${sizeText(size)}. A file over ${sizeText(limit)} is read only from the copy on disk, by the reader for its kind (an Outlook data file as a mailbox, on its own screen, by search and by the assistant's reading tools), and cannot be read whole for this.`;

/**
 * Free space left over on the volume after a file streamed into the store, so that acquiring a large file never fills
 * the disk to the last byte (the app's database and audit log are written on the same volume).
 */
const ROOM_TO_SPARE = 512 * 1024 * 1024;

/** How much space is free for this process on the volume of `dir`, in bytes. */
function freeSpaceAt(dir: string): number {
  const s = fs.statfsSync(dir);
  return s.bavail * s.bsize;
}

/**
 * What tells one state of a file on disk from another: its device and inode, size, and modification and change times
 * to the nanosecond. Writing to a file, replacing it, or changing its permissions changes its change time, which
 * ordinary tools cannot set back, so a verification remembered against this is let go by any such change.
 */
function fileStamp(file: string): string | null {
  try {
    const s = fs.statSync(file, { bigint: true });
    return `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
  } catch {
    return null;
  }
}

/** A file's SHA-256, read from disk a piece at a time. */
async function sha256OfFile(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const piece of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) hash.update(piece as Buffer);
  return hash.digest('hex');
}

/** Every byte of `piece` written: a write to a file may take fewer bytes than it was given. */
async function writeAll(out: fs.promises.FileHandle, piece: Uint8Array): Promise<void> {
  let off = 0;
  while (off < piece.length) off += (await out.write(piece, off, piece.length - off)).bytesWritten;
}

/** `pages` 3 to 5 of a text, as a text of its own with its pages numbered from 1: the page flags move with the pages. */
function textOfPages(text: ExtractedText, from: number, to: number): ExtractedText {
  const within = <T>(by: Record<number, T> | undefined): Record<number, T> | undefined => {
    const kept = Object.entries(by ?? {})
      .filter(([page]) => Number(page) >= from && Number(page) <= to)
      .map(([page, value]) => [Number(page) - from + 1, value] as const);
    return kept.length > 0 ? Object.fromEntries(kept) : undefined;
  };
  const ocr = within(text.ocr);
  const own = within(text.own);
  const tables = within(text.tables);
  const dismissed = within(text.dismissed);
  const unread = text.unread?.filter((p) => p >= from && p <= to).map((p) => p - from + 1);
  return {
    unit: text.unit,
    pages: text.pages.slice(from - 1, to),
    ...(ocr ? { ocr } : {}),
    ...(own ? { own } : {}),
    ...(unread?.length ? { unread } : {}),
    ...(tables ? { tables } : {}),
    ...(dismissed ? { dismissed } : {}),
  };
}

/** The name a part is given from its title: one every provider accepts, never empty. */
function partName(title: string, from: number, to: number): string {
  const base = title
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/, '');
  return `${base || pageRange(from, to)}.pdf`;
}

/** Who is opening a document, through what, on whose behalf and from where. Written to the audit log on every access. */
export interface AccessInfo {
  /** Audit actor: a member id, or "agent:<member id>" when the model asked. */
  actor: string;
  /**
   * The app does the reading itself, in the background, for `user` (the automated checks reading a folder): the log
   * names the app as the actor, and `user` as the person it was done for, rather than crediting the person with it.
   */
  byApp?: boolean;
  /** The tool or feature that read the document, for example "read_pages". */
  via: string;
  chatId?: string;
  /** The person the access is made for. */
  user?: { id: string; name: string };
  /** The model the content is being read for, and where that model runs. */
  model?: { profile: string; model: string; endpoint: string; access: string };
  /** The computer the access was made from. */
  client?: { ip: string[]; host: string; publicIp?: string | null; serverSeenIp?: string };
}
export class OutOfScopeError extends Error {}

/** The `derivedFrom.evidenceId` of a document the app made that has no single original: one the assistant wrote. */
export const NO_PARENT = '';

type Derivation = NonNullable<EvidenceRecord['derivedFrom']>;

/**
 * Copies the app made that are kept only on the computer that made them, because they cannot be made
 * again byte for byte: what each is called, and what to do on another computer to get one.
 */
const KEPT_WHERE_MADE: Partial<Record<Derivation['method'], (name: string, parent?: string) => string>> = {
  'frozen-pdf': (name, parent) =>
    `The frozen copy "${name}" is kept on the computer that made it and is not on this one. Freeze "${parent}" here to make your own.`,
  'video-frame': (name) =>
    `The captured frame "${name}" is kept on the computer that captured it and is not on this one.`,
  'assistant-document': (name) =>
    `The document "${name}" the assistant saved is kept on the computer where it was written and is not on this one.`,
  'model-transcript': (name, parent) =>
    `The transcript "${name}" is kept on the computer that made it and is not on this one. Transcribe "${parent}" here to make your own.`,
  'speech-transcript': (name, parent) =>
    `The speech transcript "${name}" is kept on the computer that made it and is not on this one. Transcribe "${parent}" here to make your own.`,
};

/** What one page shows once the tables a person dismissed on it are taken out (see `EvidenceStore.pageView`). */
interface PageView {
  /** The tables still found on it, as grids. */
  shown: PageTable[];
  /** The dismissals that apply to it now, by id. */
  applied: string[];
  /** The page's text with those tables written as lines; null when none applies. */
  text: string | null;
  /** The Markdown of the tables taken out. */
  written: string[];
}

/**
 * What a text version's positions file holds: for the text version it goes with (by SHA-256), the words found on each
 * page read by text recognition with their places, and the tables found there, as grids and counted.
 */
interface Positions {
  v: 1;
  textVersion: string;
  words: Record<number, ScanWord[][]>;
  grids: Record<number, PageTable[]>;
  tables?: Record<number, number>;
}

/** A place on the page, a fraction of its size, to four places: a tenth of a pixel on a page drawn 1,000 wide. */
const at4 = (n: number) => Math.round(n * 1e4) / 1e4;

/**
 * The text read from a document, as it is kept beside the document's copy; `engine` is the recognizer's, when one read
 * any of it. `fromVersion`: taken from a text version on record, which is the document's reading whichever recognizer
 * made it.
 */
type CachedText = ExtractedText & {
  name?: string;
  v?: number;
  engine?: string;
  fromVersion?: boolean;
  /** The reader that made it, for kinds of file in `READER`. */
  reader?: string;
};

/** The way of reading text in use now; kept text says which way it was read. */
const TEXT_VERSION = 6;
/**
 * For kinds of file read differently since, the first way of reading whose text is still taken: v3 reads PDF pages
 * that are scans with a short digital stamp on them; v4 a .docx with its tracked changes, hidden text, notes, headers
 * and comments; v5 an email as its headers and body, rather than as the raw message; v6 reads a PDF page that is a
 * scan with someone else's text layer, or whose own text is a poor reading, by text recognition instead, and every
 * picture and scan with the recognizer's newer settings, keeping where each word sits, setting headers, footers and
 * stamps apart from the body, and writing the tables it finds on a page as Markdown tables, their grids kept beside.
 */
const TEXT_READ_SINCE: Record<string, number> = {
  '.pdf': 6,
  '.docx': 4,
  '.eml': 5,
  ...Object.fromEntries([...IMAGE_EXT, ...HEIF_EXT].map((ext) => [ext, 6])),
};

/**
 * Kinds of file whose reader has changed in a way that has nothing to do with text recognition, with the reading their
 * kept text must say it was made by to be taken. Raising TEXT_VERSION instead would also set aside every scan's
 * recognized words and tables, which are kept under it. "sheets-2" (December 6, 2026): an .xls is read with the text
 * of its formulas, its hyperlinks, data validation, text boxes, headers and footers, charts, defined names, links and
 * macros, and its Excel 4.0 macro sheets' cells; every workbook writes time counted past a day ("[h]:mm") as Excel
 * shows it, and a formula's line breaks as spaces.
 */
const READER: Record<string, string> = Object.fromEntries(
  ['.xls', '.xlsx', '.xlsm', '.ods'].map((ext) => [ext, 'sheets-2']),
);

/** A file's path inside its project folder ("/Sub/a.pdf"), or undefined if it is not under the folder's path. */
export function inFolderOf(filePath: string, root: CloudEntry | null): string | undefined {
  const base = (root?.path ?? '').replace(/\/+$/, '');
  if (base === '') return filePath.startsWith('/') ? filePath : undefined;
  return filePath.toLowerCase().startsWith(`${base.toLowerCase()}/`) ? filePath.slice(base.length) : undefined;
}

/** How many pages earlier versions of the app read by text recognition, at most. */
const OLD_OCR_LIMIT = 300;

/** Parsed text files held in memory at once; past this the oldest is dropped, so a long session does not hold every document it read. */
const PARSED_TEXT_CACHE_MAX = 8;
/** Dismissal views held in memory; past this all are dropped, since each is cheap to make again from the kept text. */
const DISMISSED_VIEWS_MAX = 400;
/** Page layouts held for tables a person dismissed; few, since each holds the words of every page of a document. */
const DISMISSED_LAYOUTS_MAX = 4;
/** Slack after a grace period ends, so the release runs after the last hold has expired, not as it does. */
const GRACE_SLACK_MS = 50;

/**
 * The words written into a text version's file, frozen. That file's SHA-256 is stored with the document and checked
 * each time it is read, and a text version made again must come out byte for byte the same as the one on record. So
 * these strings are part of a hashed format: do not edit them, fix a typo in them, or translate them. A change of
 * wording is a new version of the format (a `_V2` beside this, chosen by what the record says), never an edit.
 * tests/evidence.test.ts pins the bytes and their hash.
 */
const TEXT_VERSION_FORMAT_V1 = {
  header: (name: string, sha256: string, engine: string) =>
    `Plain-text version of "${name}"\nMade from the file with SHA-256 ${sha256}\nRecogniser: ${engine}\n` +
    'OCR can misread characters. Check anything that matters against the original.',
  where: (unit: string, n: number) => `${unit} ${n}`,
  whereTimed: (unit: string, n: number, seconds: number) => `${unit} ${n} at ${seconds.toFixed(1)} seconds`,
  howOcr: (confidence: number) => `read by OCR, confidence ${confidence}%`,
  howFile: 'text taken from the file',
  setAside: (unit: string, n: number, reasons: string[], text: string) =>
    `\n\n--- ${unit} ${n}: ${ASIDE_LABEL} (${reasons.join('; ')}) ---\n${text}`,
} as const;

/**
 * Content-addressed evidence store. Every document the agent reads is first
 * acquired here: stat'ed, downloaded, hashed, checked against the provider's
 * own hash, written read-only under its SHA-256, and logged.
 */
export class EvidenceStore {
  /** Sealed copies: kept until removed by a person. */
  private readonly dir: string;
  /** Working copies: here only while a review step needs them, then deleted. */
  private readonly tmp: string;
  /**
   * Whether to keep a sealed copy of each document opened. When this says no, a document is held
   * only while it is being read and is fetched again from its source the next time, checked against
   * the fingerprint recorded for it. Unset (as in most tests) means keep.
   */
  keepCopies: (() => boolean) | null = null;
  /** How to reach a record's file again. Set by the app; without it only kept copies can be read. */
  resolve: ((rec: EvidenceRecord) => { connector: Connector; source?: Source } | null) | null = null;
  /** Called once for each newly created record (not for reuse of a stored copy). */
  onAcquire: ((rec: EvidenceRecord) => void) | null = null;
  /** A copy of a document the app derived, read back from where it was saved beside the originals, if one is there. */
  fetchShared: ((rec: EvidenceRecord) => Promise<Buffer | null>) | null = null;
  /** The positions file saved beside a text version in the app's folder of the project's folder, or null. */
  fetchPositions: ((version: EvidenceRecord) => Promise<Buffer | null>) | null = null;
  /** A text version was given its positions file after it was made: it is saved beside it as well. */
  onPositions: ((version: EvidenceRecord) => void) | null = null;
  /** Reads text in images and scanned pages. Set by the app; absent in most tests. */
  ocr: ExtractOptions['ocr'];
  /** How many scanned pages of one document are read at once: as many as the recognizer reads side by side. */
  ocrParallel = 1;
  /** Documents being read by text recognition now, by evidence id. */
  readonly ocrJobs = new Map<string, OcrJob>();
  /** Told each time a document's reading by text recognition starts, moves on a page, or ends. */
  onOcrJob: ((job: OcrJob) => void) | null = null;
  /** Transcripts a model is writing now, by document, listed and announced beside the readings. */
  readonly transcribeJobs = new Map<string, OcrJob>();
  /** Tell the screens how a transcript being written is getting on. */
  tellJob(job: OcrJob): void {
    this.onOcrJob?.({ ...job });
  }
  /** Name of the recognizer behind `ocr`, recorded on every text version it produces. */
  ocrEngine = 'OCR';
  /** Decodes videos into still pictures. Set by the app; absent in most tests. */
  video: VideoOpener | undefined;
  /**
   * The passwords kept for a document's project that may open it if it was saved with a password to open. Set by
   * the app; absent in most tests, where such a document stays closed.
   */
  passwords: ((rec: EvidenceRecord) => string[]) | null = null;
  /**
   * The passwords already found not to open a document, by the document's SHA-256. Working out whether a password
   * fits takes a tenth of a second by design, and a document none of them opens is read again and again (on its
   * screen, by search, by the assistant): each is tried against it once, not every time. Kept in memory only.
   */
  private readonly refused = new Map<string, Set<string>>();
  /**
   * Which files may be acquired, and which are streamed to disk rather than read into memory (`acquisitionRoute`).
   * Tests set smaller limits, so the large-file path is tried on small files.
   */
  limits: AcquisitionLimits = DEFAULT_LIMITS;
  /** The caps on reading an Outlook data file, in place of the reader's own (`PST_LIMITS`). Tests set smaller ones. */
  pstLimits: PstLimits | null = null;
  /** How many bytes are free on the volume of a folder. Tests replace it to play a full disk. */
  freeBytes: (dir: string) => number = freeSpaceAt;
  /** Files being streamed in: here until their SHA-256 is known, then renamed into place, or deleted on failure. */
  private readonly incoming: string;
  /**
   * Copies `verifiedPath` has hashed and found right, by path, with the state of the file when it was hashed
   * (`fileStamp`). A copy found in the same state again is not hashed again; one that has changed in any way is.
   */
  private readonly verifiedFiles = new Map<string, string>();
  /** Copies being hashed by `verifiedPath` now, so two readers asking at once wait for the one hashing. */
  private readonly verifying = new Map<string, Promise<void>>();

  constructor(
    dataDir: string,
    private readonly store: Store,
    private readonly audit: AuditLog,
  ) {
    this.dir = path.join(dataDir, 'evidence');
    this.tmp = path.join(dataDir, 'evidence-working');
    this.incoming = path.join(dataDir, 'evidence-incoming');
    fs.mkdirSync(this.dir, { recursive: true });
    // Nothing from an earlier run is left lying around, even after a crash: working copies, and files half streamed in.
    fs.rmSync(this.tmp, { recursive: true, force: true });
    fs.mkdirSync(this.tmp, { recursive: true });
    fs.rmSync(this.incoming, { recursive: true, force: true });
  }

  /** Where a document's bytes are, or would be put: the sealed copy if there is one, else the working copy. */
  private blobPath(sha256: string): string {
    const kept = path.join(this.dir, sha256);
    return fs.existsSync(kept) ? kept : path.join(this.tmp, sha256);
  }

  private putBytes(sha256: string, bytes: Buffer, keep: boolean): void {
    const file = path.join(keep ? this.dir : this.tmp, sha256);
    if (!fs.existsSync(file)) atomicWrite(file, bytes, keep ? 0o444 : 0o600);
  }

  /**
   * Download a file into the store a piece at a time, working out its SHA-256, and the source's own hash where the
   * connector can (`hasher`), as the pieces go by. Nothing is held whole in memory. This is how every file from a
   * cloud connector that reads a piece at a time is acquired, whatever its size, and the only way a file too large
   * for memory (`acquisitionRoute` says `stream`) is. `cap` is the most bytes it may send: the large limit for a file
   * routed `stream`, the in-memory limit for one small enough to read whole, so a source that said a smaller size
   * cannot slip a larger file past the limit its readers work to. The pieces go to a file of their own in `incoming`,
   * which is renamed to its SHA-256 beside the other copies (sealed if `keep`, else working) only once that is known,
   * the source's hash matched, and it is the one `expect`ed when one is; otherwise, and on any failure, it is deleted.
   * So a failed or broken-off download leaves nothing behind and can simply be tried again. `placed` says whether the
   * copy is now in the store.
   */
  private async streamIn(
    connector: Connector,
    entry: CloudEntry,
    opts: { keep: boolean; providerHash?: { algo: string; value: string }; expect?: string; cap?: number },
  ): Promise<{ sha256: string; size: number; verified: boolean | null; placed: boolean }> {
    if (!connector.downloadStream)
      throw new Error(
        `"${entry.name}" is ${sizeText(entry.size ?? 0)}. A file over ${sizeText(this.limits.inMemory)} can be acquired only from a place the app reads a piece at a time, and this one is not read that way.`,
      );
    const cap = opts.cap ?? this.limits.large;
    const need = (entry.size ?? 0) + ROOM_TO_SPARE;
    // The folder for files coming in is on the same volume as the copies, so the rename into place is not a copy.
    const free = this.freeBytes(this.dir);
    if (free < need) throw new Error(this.noRoomText(entry, free, need));
    const theirs = opts.providerHash ? (connector.hasher?.(opts.providerHash.algo) ?? null) : null;
    const ours = createHash('sha256');
    const partial = path.join(this.incoming, `${newId('in')}.partial`);
    let size = 0;
    try {
      // Made only while something is coming in, and taken away again once nothing is.
      fs.mkdirSync(this.incoming, { recursive: true });
      const out = await fs.promises.open(partial, 'wx', 0o600);
      try {
        for await (const piece of connector.downloadStream(entry)) {
          size += piece.length;
          // The source said a smaller size; what it sends is not let past the limit.
          if (size > cap) throw new Error(refusalText(entry.name, size, { ...this.limits, inMemory: cap, large: cap }));
          ours.update(piece);
          theirs?.update(piece);
          await writeAll(out, piece);
        }
        await out.sync();
      } finally {
        await out.close();
      }
      const sha256 = ours.digest('hex');
      const verified = theirs ? theirs.digest() === opts.providerHash!.value : null;
      const file = path.join(opts.keep ? this.dir : this.tmp, sha256);
      const placed = verified !== false && (opts.expect === undefined || opts.expect === sha256);
      if (placed && !fs.existsSync(file)) {
        fs.chmodSync(partial, opts.keep ? 0o444 : 0o600);
        fs.renameSync(partial, file);
      }
      return { sha256, size, verified, placed };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOSPC')
        throw new Error(this.noRoomText(entry, null, need), { cause: err });
      throw err;
    } finally {
      fs.rmSync(partial, { force: true });
      try {
        fs.rmdirSync(this.incoming);
      } catch {
        /* another file is still coming in */
      }
    }
  }

  /** Why a large file was not acquired for want of space, in words a person can act on. */
  private noRoomText(entry: CloudEntry, free: number | null, need: number): string {
    const room = free === null ? 'the disk filled up while it was being copied' : `${sizeText(free)} is free there`;
    return (
      `There is not enough free space on this computer to acquire "${entry.name}" (${sizeText(entry.size ?? 0)}): ` +
      `the app needs ${sizeText(need)} where it keeps its copies, and ${room}. Free some space, then try again.`
    );
  }

  /**
   * Working copies of documents someone has open on screen, by fingerprint: how many screens have
   * each open, and until when one just fetched, or one just closed, is kept. Reading a document is
   * reading it until it is closed, so its copy stays until then instead of being fetched from its
   * source again for every page.
   *
   * A document closed on its last screen is not let go at once but after `graceMs` (a few seconds), so
   * moving between screens that show the same document (one screen to two side by side, a part to its
   * file, one version beside the other) does not delete the copy and everything read from it, and read
   * it all again. Left alone, it is let go when the grace ends (`afterGrace` is told, and releases what
   * nothing holds): an unheld working copy does not linger beyond that.
   */
  private readonly held = new Map<string, { open: number; until: number }>();
  graceMs = 5_000;
  /** Called when the grace after a close has ended, to release what nothing holds any more. */
  afterGrace: (() => void) | null = null;

  /** The fingerprints a screen on this document needs at hand: its own, and the document it reads as (a text version's or a part's original). */
  private heldFor(rec: EvidenceRecord): string[] {
    const reads = rec.derivedFrom?.method === 'ocr-text' || rec.derivedFrom?.method === 'split-pdf';
    const parent = reads ? this.parentOf(rec) : undefined;
    return parent ? [rec.sha256, parent.sha256] : [rec.sha256];
  }

  /** A screen has this document open (true) or has closed it (false). */
  hold(rec: EvidenceRecord, open: boolean): void {
    for (const sha of this.heldFor(rec)) {
      const h = this.held.get(sha) ?? { open: 0, until: 0 };
      h.open = Math.max(0, h.open + (open ? 1 : -1));
      // Closed on every screen: kept only for the grace, which ends the short hold for opening it as well.
      if (!open && h.open === 0) {
        h.until = Date.now() + this.graceMs;
        setTimeout(() => this.afterGrace?.(), this.graceMs + GRACE_SLACK_MS).unref?.();
      }
      this.held.set(sha, h);
    }
  }

  /** Keep this document's copy for a short while, for the screen that is about to open it. */
  holdBriefly(rec: EvidenceRecord, ms = 60_000): void {
    for (const sha of this.heldFor(rec)) {
      const h = this.held.get(sha) ?? { open: 0, until: 0 };
      h.until = Math.max(h.until, Date.now() + ms);
      this.held.set(sha, h);
    }
  }

  /**
   * Forget a deleted project's documents, and delete each kept copy no other project still uses,
   * with everything kept beside it: the text read from it, and stills made from it.
   */
  forgetProject(projectId: string): void {
    const db = this.store.db;
    // A text version's positions file is kept by its own SHA-256, and goes with it.
    const shasOf = (e: EvidenceRecord) => [e.sha256, ...(e.positions ? [e.positions.sha256] : [])];
    const gone = new Set(db.evidence.filter((e) => e.projectId === projectId).flatMap(shasOf));
    db.evidence = db.evidence.filter((e) => e.projectId !== projectId);
    for (const e of db.evidence) for (const sha of shasOf(e)) gone.delete(sha);
    if (gone.size === 0) return;
    for (const dir of [this.dir, this.tmp]) {
      for (const name of fs.readdirSync(dir)) {
        // "<sha256>" is the copy; "<sha256>.<something>" was worked out from it.
        if (gone.has(name.split('.')[0])) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      }
    }
  }

  /** Delete every working copy no one has open on screen. Called when no review step is running any more. */
  releaseWorkingCopies(): void {
    const now = Date.now();
    for (const [sha, h] of this.held) if (h.open === 0 && h.until <= now) this.held.delete(sha);
    if (this.held.size === 0) {
      fs.rmSync(this.tmp, { recursive: true, force: true });
      fs.mkdirSync(this.tmp, { recursive: true });
      return;
    }
    for (const name of fs.readdirSync(this.tmp)) {
      // A working copy, or something derived from it, whose document is still open is left alone.
      if (![...this.held.keys()].some((sha) => name.startsWith(sha)))
        fs.rmSync(path.join(this.tmp, name), { recursive: true, force: true });
    }
  }

  /** Whether a sealed copy of this document is kept on this computer. */
  isKept(rec: EvidenceRecord): boolean {
    return fs.existsSync(path.join(this.dir, rec.sha256));
  }

  /**
   * Make sure the document's bytes are at hand, fetching them from the source again if no copy is
   * held. What comes back must match the fingerprint recorded when the document was first opened;
   * if the file has changed since, that is an error to report, never something to read past.
   */
  async ensure(rec: EvidenceRecord): Promise<void> {
    if (this.hasCopy(rec)) return;
    const parent = this.parentOf(rec);
    // A file unpacked from an archive is never saved beside the originals (it is in the archive), so none is looked for.
    if (rec.derivedFrom && this.fetchShared && !isArchiveEntry(rec)) {
      // Made on a teammate's computer (or lost from this one): take the saved copy, but only if it is exactly what the record says it is.
      const shared = await this.adoptShared(rec);
      if (shared === 'mismatch')
        throw new IntegrityError(
          `The copy of "${rec.name}" saved beside the originals does not match its recorded SHA-256 ${rec.sha256}. It may have been changed there.`,
        );
      if (shared === 'adopted') return;
    }
    const keptWhereMade = rec.derivedFrom && KEPT_WHERE_MADE[rec.derivedFrom.method];
    if (keptWhereMade && (parent || rec.derivedFrom!.method === 'assistant-document'))
      throw new Error(keptWhereMade(rec.name, parent?.name));
    if (parent && rec.derivedFrom?.method === 'email-attachment') {
      // Unpacking is exact, so the attachment is taken from the email again and must come out byte for byte the same.
      await this.ensure(parent);
      const again = (await this.unpacked(parent, rec.derivedFrom.part ?? '')).data;
      if (sha256Hex(again) !== rec.sha256)
        throw new IntegrityError(
          `The attachment "${rec.name}" could not be taken from "${parent.name}" again exactly.`,
        );
      this.putBytes(rec.sha256, again, true);
      return;
    }
    if (parent && isArchiveEntry(rec)) {
      // Unpacking is exact, so the file is taken from the archive again, under the same limits, and must come out byte
      // for byte the same.
      await this.ensure(parent);
      let again: Buffer;
      try {
        again = unpackByPath(this.readVerified(parent), rec.derivedFrom!.part ?? '', this.archiveDepth(parent));
      } catch (err) {
        throw new IntegrityError(`"${rec.name}" could not be taken from the archive "${parent.name}" again.`, {
          cause: err,
        });
      }
      if (sha256Hex(again) !== rec.sha256)
        throw new IntegrityError(`"${rec.name}" could not be taken from the archive "${parent.name}" again exactly.`);
      this.putBytes(rec.sha256, again, true);
      return;
    }
    if (parent && rec.derivedFrom?.method === 'split-pdf') {
      // Cutting the pages out is exact, so the part is cut from the original again and must come out byte for byte the same.
      const [from, to] = rec.derivedFrom.pages ?? [0, 0];
      await this.ensure(parent);
      const again = await splitPages(this.readVerified(parent), from, to);
      if (sha256Hex(again) !== rec.sha256)
        throw new IntegrityError(`The part "${rec.name}" could not be cut from "${parent.name}" again exactly.`);
      this.putBytes(rec.sha256, again, true);
      return;
    }
    if (parent && rec.derivedFrom?.method === 'ocr-pdf') {
      // The layer is laid from the words kept beside the original's reading, so it is made again the same way;
      // a reading made by an earlier recognizer or other settings cannot be relied on to give the same words.
      if (rec.derivedFrom.engine !== this.ocrEngine)
        throw new Error(
          `The searchable copy "${rec.name}" was made with an earlier way of reading ("${rec.derivedFrom.engine}"), is not kept on this computer, and cannot be made again here.`,
        );
      await this.ensure(parent);
      const text = await this.text(parent);
      const again = await this.searchableBytes(parent, text);
      if (sha256Hex(again) !== rec.sha256)
        throw new IntegrityError(`The searchable copy of "${parent.name}" could not be made again exactly.`);
      this.putBytes(rec.sha256, again, true);
      return;
    }
    if (parent && rec.derivedFrom?.method === 'picture-copy') {
      // Decoding is exact, so the copy is made again from the original and must come out byte for byte the same.
      await this.ensure(parent);
      const again = (await heicToPng(this.readVerified(parent))).png;
      if (sha256Hex(again) !== rec.sha256)
        throw new IntegrityError(
          `The PNG copy of "${parent.name}" could not be made again exactly. A different decoder may have been used.`,
        );
      this.putBytes(rec.sha256, again, true);
      return;
    }
    if (parent) {
      // A text version made by an earlier recognizer or settings cannot be made again: the original reads differently now.
      if (rec.derivedFrom?.method === 'ocr-text' && rec.derivedFrom.engine !== this.ocrEngine)
        throw new Error(
          `The text version "${rec.name}" was made with an earlier way of reading ("${rec.derivedFrom.engine}"), is not kept on this computer, and cannot be made again here.`,
        );
      // A text version was made here from the original, so it is made again the same way.
      const text = await this.text(parent);
      const bytes = this.textVersionBytes(parent, text);
      if (sha256Hex(bytes) !== rec.sha256)
        throw new IntegrityError(`The text version of "${parent.name}" could not be reproduced exactly.`);
      this.putBytes(rec.sha256, bytes, false);
      return;
    }
    const found = this.resolve?.(rec);
    if (found?.source?.unreachable) {
      // A shared folder this person's account has no access to: not looked for by someone else's path.
      throw new Error(
        `"${rec.name}" cannot be opened on this computer: it is in a folder the account connected here has no access to, and no copy of it is kept here.`,
      );
    }
    if (!found) {
      // No account of this person's is connected for where the file is kept (a teammate's shared folder, usually).
      throw new Error(
        `"${rec.name}" cannot be opened on this computer: no account that can reach its folder is connected here. Ask whoever shared the project for access to the folder, then connect that account under Settings › Cloud storage.`,
      );
    }
    let entry;
    let bytes: Buffer | null = null;
    let streamed: string | null = null;
    try {
      entry = await this.statAgain(rec, found);
      // What was acquired was within its limit, so a file over it is no longer that file; it is not fetched to find
      // out. A cloud file is streamed to disk when the connector reads a piece at a time, as when it was acquired;
      // a file too large for memory is streamed, and kept only if it is the one on record.
      const route = acquisitionRoute(rec.name, entry.size, this.limits);
      const stream =
        route === 'stream' ||
        (route === 'memory' && rec.provider !== 'local' && Boolean(found.connector.downloadStream));
      if (stream)
        streamed = (
          await this.streamIn(found.connector, entry, {
            keep: false,
            expect: rec.sha256,
            cap: route === 'stream' ? this.limits.large : this.limits.inMemory,
          })
        ).sha256;
      else if (route === 'memory') bytes = await found.connector.download(entry);
    } catch (err) {
      // The provider says this account may not see the file, or that it is not there. Its own wording is of no use to a reader.
      if (err instanceof CloudApiError && [401, 403, 404, 409].includes(err.status)) {
        throw new Error(
          `"${rec.name}" cannot be opened: the account connected here cannot reach it where it is stored. It may not have been given access to the project's folder, or the file may have been moved or deleted there. Ask whoever shared the project.`,
          { cause: err },
        );
      }
      throw err;
    }
    const nowSha256 = bytes ? sha256Hex(bytes) : streamed;
    if (nowSha256 === null || nowSha256 !== rec.sha256) {
      this.audit.append({
        actor: 'system',
        projectId: rec.projectId,
        action: 'evidence.changed_at_source',
        detail: {
          evidenceId: rec.id,
          path: rec.path,
          recordedSha256: rec.sha256,
          nowSha256,
          ...(nowSha256 ? {} : { nowSize: entry.size }),
          recordedVersion: rec.version,
          nowVersion: entry.version ?? null,
        },
      });
      throw new IntegrityError(
        `"${rec.name}" has changed at its source since it was acquired: what is there now does not match the recorded SHA-256 ${rec.sha256}. ` +
          'Open it again with open_document to acquire the current version as a new record.',
      );
    }
    if (bytes) this.putBytes(rec.sha256, bytes, false);
  }

  get(evidenceId: string, projectId: string): EvidenceRecord {
    const rec = this.store.db.evidence.find((e) => e.id === evidenceId && e.projectId === projectId);
    if (!rec) throw new Error(`No evidence record ${evidenceId} in this project.`);
    return rec;
  }

  /**
   * The one way to get at a document's content for a tool, a retrieval step or anything else that
   * reads it: returns the record and writes who opened it, with which model and from where. Opening
   * a derived document also records an access to the document it was made from.
   */
  open(evidenceId: string, projectId: string, info: AccessInfo): EvidenceRecord {
    const rec = this.get(evidenceId, projectId);
    const { via, chatId, user, model, client } = info;
    const actor = info.byApp ? 'system' : info.actor;
    const log = (r: EvidenceRecord, through?: EvidenceRecord) =>
      this.audit.append({
        actor,
        projectId,
        action: 'evidence.access',
        detail: {
          evidenceId: r.id,
          name: r.name,
          sha256: r.sha256,
          via,
          ...(chatId ? { chatId } : {}),
          ...(through ? { throughDerivative: through.id, derivativeName: through.name } : {}),
          ...(user ? { userId: user.id, userName: user.name } : {}),
          ...(model
            ? { modelProfile: model.profile, model: model.model, endpoint: model.endpoint, access: model.access }
            : {}),
          ...(client
            ? {
                clientIp: client.ip,
                clientHost: client.host,
                clientPublicIp: client.publicIp ?? null,
                ...(client.serverSeenIp ? { serverSeenIp: client.serverSeenIp } : {}),
              }
            : {}),
        },
      });
    log(rec);
    const parent = this.parentOf(rec);
    if (parent) log(parent, rec);
    return rec;
  }

  /** Whether this computer holds the bytes. A record shared by a teammate describes a file their computer holds. */
  hasCopy(rec: EvidenceRecord): boolean {
    return fs.existsSync(this.blobPath(rec.sha256));
  }

  /**
   * Record a copy the app made from a document as evidence of its own, linked to the original, and
   * keep its bytes. `ending` is added to the original's name and path; `from` is what else the record
   * says about how it was made, and `logged` what else the audit log does.
   */
  private derive(
    parent: EvidenceRecord,
    bytes: Buffer,
    d: {
      method: Derivation['method'];
      engine: string;
      fileRef: string;
      ending: string;
      /** The record's name, when it is not the original's name with `ending` added: a part is named by its title. */
      name?: string;
      /** The record's path, when it is not the original's path with `ending` added: a file from an archive is under it. */
      path?: string;
      /** Who the audit log says did it. */
      actor: string;
      /** Who the record says acquired it, when that is not the same. */
      acquiredBy?: string;
      from?: Partial<Derivation>;
      logged?: Record<string, unknown>;
      /** What else the record holds from the start (a text version's positions file), so teammates receive it too. */
      extra?: Pick<EvidenceRecord, 'positions'>;
    },
  ): EvidenceRecord {
    const sha256 = sha256Hex(bytes);
    this.putBytes(sha256, bytes, true);
    const rec: EvidenceRecord = {
      id: newId('ev'),
      projectId: parent.projectId,
      sourceId: parent.sourceId,
      provider: parent.provider,
      fileRef: d.fileRef,
      name: d.name ?? `${parent.name}.${d.ending}`,
      path: d.path ?? `${parent.path}.${d.ending}`,
      version: parent.version,
      size: bytes.length,
      sha256,
      providerHash: null,
      providerHashVerified: null,
      modifiedAt: null,
      acquiredAt: now(),
      acquiredBy: d.acquiredBy ?? d.actor,
      derivedFrom: { evidenceId: parent.id, sha256: parent.sha256, method: d.method, engine: d.engine, ...d.from },
      ...d.extra,
    };
    this.store.db.evidence.push(rec);
    this.store.save();
    this.audit.append({
      actor: d.actor,
      projectId: parent.projectId,
      action: 'evidence.derive',
      detail: {
        evidenceId: rec.id,
        name: rec.name,
        sha256,
        size: rec.size,
        method: d.method,
        ...(d.logged ?? { engine: d.engine }),
        parentEvidenceId: parent.id,
        parentSha256: parent.sha256,
      },
    });
    this.onAcquire?.(rec);
    return rec;
  }

  /** The formatted transcript a model wrote of a document, when there is one. */
  transcriptOf(rec: EvidenceRecord): EvidenceRecord | undefined {
    return this.store.db.evidence.find(
      (e) => e.derivedFrom?.evidenceId === rec.id && e.derivedFrom.method === 'model-transcript',
    );
  }

  /**
   * Record a model's formatted transcript of a document as evidence of its own, linked to the
   * original. Always kept: a model does not write the same words twice, so it cannot be remade.
   */
  addTranscript(
    parent: EvidenceRecord,
    bytes: Buffer,
    actor: string,
    engine: string,
    as: 'md' | 'pdf' = 'md',
  ): EvidenceRecord {
    return this.derive(parent, bytes, {
      method: 'model-transcript',
      engine,
      actor,
      ending: as === 'pdf' ? 'transcribed.pdf' : 'transcript.md',
      fileRef: `derived:${parent.id}:model-transcript:${sha256Hex(bytes).slice(0, 12)}`,
    });
  }

  /** The speech transcripts made of a recording, newest last. */
  speechTranscriptOf(rec: EvidenceRecord): EvidenceRecord | undefined {
    return this.store.db.evidence
      .filter((e) => e.derivedFrom?.evidenceId === rec.id && e.derivedFrom.method === 'speech-transcript')
      .at(-1);
  }

  /**
   * Record the speech written out from a recording as evidence of its own, linked to the original.
   * Always kept: a recognizer on another computer, or a later version of it, may hear it differently.
   */
  addSpeechTranscript(parent: EvidenceRecord, bytes: Buffer, actor: string, engine: string): EvidenceRecord {
    return this.derive(parent, bytes, {
      method: 'speech-transcript',
      engine,
      actor,
      ending: 'speech.txt',
      fileRef: `derived:${parent.id}:speech-transcript:${sha256Hex(bytes).slice(0, 12)}`,
    });
  }

  /**
   * Record a document the assistant wrote in a session (a timeline, a table, a memo) as a new
   * document of its own. It has no parent: it stands on its own, with `basedOn` listing the documents
   * it is drawn from. It is always a new record, so nothing the assistant saves can take the place of,
   * or change, anything already on record. `name` and `path` are where the file was (or will be) saved;
   * `savedTo` is the file on this computer, for a folder there.
   */
  addAssistantDocument(args: {
    basedOn: EvidenceRecord[];
    name: string;
    path: string;
    savedTo?: string;
    bytes: Buffer;
    actor: string;
    engine: string;
    chatId: string;
    /** What was checked in it when it was saved: quotations found word for word, and links to a page with no quotation. */
    checked?: { quotations: number; pageLinks: number };
  }): EvidenceRecord {
    const { basedOn, bytes, actor, engine, chatId, checked } = args;
    const first = basedOn[0];
    if (!first) throw new Error('A saved document must name at least one document it is based on.');
    if (basedOn.some((b) => b.projectId !== first.projectId))
      throw new OutOfScopeError('Every document it is based on must be in the same project.');
    const sha256 = sha256Hex(bytes);
    this.putBytes(sha256, bytes, true);
    const id = newId('ev');
    const rec: EvidenceRecord = {
      // Filed in the source of the first document it is based on: that is the folder it is saved in.
      id,
      projectId: first.projectId,
      sourceId: first.sourceId,
      provider: first.provider,
      fileRef: `derived:assistant-document:${id}`,
      name: args.name,
      path: args.path,
      version: null,
      size: bytes.length,
      sha256,
      providerHash: null,
      providerHashVerified: null,
      modifiedAt: null,
      acquiredAt: now(),
      acquiredBy: actor,
      ...(args.savedTo ? { savedTo: args.savedTo } : {}),
      derivedFrom: {
        evidenceId: NO_PARENT,
        sha256: '',
        method: 'assistant-document',
        engine,
        chatId,
        basedOn: basedOn.map((b) => b.id),
      },
    };
    this.store.db.evidence.push(rec);
    this.store.save();
    this.audit.append({
      actor,
      projectId: first.projectId,
      action: 'evidence.derive',
      detail: {
        evidenceId: rec.id,
        name: rec.name,
        path: rec.path,
        sha256,
        size: rec.size,
        method: 'assistant-document',
        engine,
        chatId,
        basedOn: basedOn.map((b) => b.id),
        ...(checked ? { quotationsChecked: checked.quotations, pageLinks: checked.pageLinks } : {}),
      },
    });
    this.onAcquire?.(rec);
    return rec;
  }

  /** The frozen PDF made from a document, when there is one. */
  frozenOf(rec: EvidenceRecord): EvidenceRecord | undefined {
    return this.store.db.evidence.find(
      (e) => e.derivedFrom?.evidenceId === rec.id && e.derivedFrom.method === 'frozen-pdf',
    );
  }

  /**
   * Record a PDF made from a document's text as evidence of its own, linked to the original. Unlike
   * a working copy it is always kept: it is what people mark up, and it cannot be made again
   * byte for byte.
   */
  addFrozen(parent: EvidenceRecord, bytes: Buffer, actor: string, engine: string): EvidenceRecord {
    return (
      this.frozenOf(parent) ??
      this.derive(parent, bytes, {
        method: 'frozen-pdf',
        engine,
        actor,
        ending: 'frozen.pdf',
        fileRef: `derived:${parent.id}:frozen-pdf`,
      })
    );
  }

  /** Every searchable PDF copy made of a document, the earliest first, whichever recognizer's reading it carries. */
  searchablesOf(rec: EvidenceRecord): EvidenceRecord[] {
    return this.store.db.evidence.filter(
      (e) => e.derivedFrom?.evidenceId === rec.id && e.derivedFrom.method === 'ocr-pdf',
    );
  }

  /**
   * A copy of a scanned PDF with the words the recognizer read laid over its pages as a hidden text layer, so any
   * PDF reader can search, select and copy its text. Made from the words kept beside the document's reading (it is
   * read first if it has not been), never by reading a second time; the same words make the same bytes, so a copy
   * already made is returned as it is. Only a PDF the recognizer read: an original, or a part of one.
   */
  async makeSearchablePdf(rec: EvidenceRecord, actor: string): Promise<EvidenceRecord> {
    const ext = path.extname(rec.name).toLowerCase();
    if (ext !== '.pdf' || (!standsAlone(rec) && rec.derivedFrom?.method !== 'split-pdf'))
      throw new Error(`A searchable PDF can be made of a PDF read by text recognition, not of "${rec.name}".`);
    const text = await this.text(rec);
    if (!text.ocr || Object.keys(text.ocr).length === 0)
      throw new Error(
        `"${rec.name}" has no pages read by text recognition, so there is no text to lay over its pages.`,
      );
    const bytes = await this.searchableBytes(rec, text);
    const sha256 = sha256Hex(bytes);
    const same = this.searchablesOf(rec).find((e) => e.sha256 === sha256);
    if (same) {
      // Its copy was lost and the words kept make it again exactly: keep it this time.
      if (!this.hasCopy(same)) this.putBytes(sha256, bytes, true);
      return same;
    }
    const made = sha256Hex(Buffer.from(this.ocrEngine)).slice(0, 8);
    return this.derive(rec, bytes, {
      method: 'ocr-pdf',
      engine: this.ocrEngine,
      actor,
      ending: 'ocr.pdf',
      fileRef: `derived:${rec.id}:ocr-pdf:${made}:${sha256.slice(0, 8)}`,
      logged: { engine: this.ocrEngine },
    });
  }

  /**
   * A scanned PDF as a person is handed it when it leaves the app (with its comments, or saved as a copy): its own
   * pages with the words read on them laid over as hidden text, so a PDF reader can search, select and copy them.
   * Made now from the words kept beside the document's reading, and kept nowhere: the same original and words make
   * the same bytes, so nothing is lost by making it each time, and a scan is not stored twice. Null for a document
   * that is not a PDF the recognizer read (an original or a part). Throws when it is one and the copy cannot be
   * made: the words of a read page are not kept here, or the PDF is encrypted.
   */
  async searchableCopy(rec: EvidenceRecord): Promise<{ bytes: Buffer; sha256: string; engine: string } | null> {
    const ext = path.extname(rec.name).toLowerCase();
    if (ext !== '.pdf' || (!standsAlone(rec) && rec.derivedFrom?.method !== 'split-pdf')) return null;
    const text = await this.text(rec);
    if (!text.ocr || Object.keys(text.ocr).length === 0) return null;
    const bytes = await this.searchableBytes(rec, text);
    return { bytes, sha256: sha256Hex(bytes), engine: this.ocrEngine };
  }

  /**
   * The bytes of a document's searchable copy: its own pages with the words kept for each page the recognizer read
   * laid over them. Throws when a read page's words are not kept, so the copy is never made with a page missing.
   */
  private async searchableBytes(rec: EvidenceRecord, text: ExtractedText): Promise<Buffer> {
    await this.ensure(rec);
    const pages: PageWords[] = [];
    for (const page of Object.keys(text.ocr ?? {}).map(Number)) {
      const lines = this.keptWords(rec, page);
      if (!lines)
        throw new Error(
          `The words read on page ${page} of "${rec.name}" are not kept here. Read it again with text recognition, then make the searchable PDF.`,
        );
      pages.push({ page, words: lines.flat() });
    }
    // The words are places in each page's picture: they are laid through where that picture sits on its page.
    const original = this.readVerified(rec);
    const placed = await pdfPicturePlacements(
      original,
      pages.map((p) => p.page),
    );
    return addSearchableLayer(
      original,
      pages.map((p) => ({ ...p, picture: placed.get(p.page) })),
    );
  }

  /**
   * Record a still picture captured from a video as evidence of its own, linked to the video and
   * the moment. Always kept: it is what the person looked at and wrote about.
   */
  addFrame(parent: EvidenceRecord, bytes: Buffer, atSeconds: number, actor: string): EvidenceRecord {
    const ms = Math.round(atSeconds * 1000);
    const fileRef = `derived:${parent.id}:frame:${ms}`;
    const existing = this.store.db.evidence.find((e) => e.projectId === parent.projectId && e.fileRef === fileRef);
    return (
      existing ??
      this.derive(parent, bytes, {
        method: 'video-frame',
        engine: 'captured in the review screen',
        actor,
        fileRef,
        ending: `frame-${clock(atSeconds).replace(/:/g, '-')}.jpg`,
        from: { atSeconds: ms / 1000 },
        logged: { atSeconds: ms / 1000 },
      })
    );
  }

  /**
   * Whether a document is a HEIC or HEIF photograph, by its name or, failing that, the first bytes of its content: only
   * the header is read, and every read of the picture itself is verified.
   */
  isHeicPhoto(rec: EvidenceRecord): boolean {
    if (!standsAlone(rec)) return false;
    if (HEIF_EXT.has(path.extname(rec.name).toLowerCase())) return true;
    if (!this.hasCopy(rec)) return false;
    const head = Buffer.alloc(12);
    const fd = fs.openSync(this.blobPath(rec.sha256), 'r');
    try {
      return isHeic(head.subarray(0, fs.readSync(fd, head, 0, 12, 0)));
    } finally {
      fs.closeSync(fd);
    }
  }

  /** The attachment of an email already unpacked, by which it is ("0.2": the first message's third attachment). */
  attachmentOf(email: EmailRecordRef, part: string): EvidenceRecord | undefined {
    return this.store.db.evidence.find(
      (e) =>
        e.derivedFrom?.evidenceId === email.id &&
        e.derivedFrom.method === 'email-attachment' &&
        e.derivedFrom.part === part,
    );
  }

  /**
   * An attachment of an email, unpacked as a document of its own and linked to the email: byte for byte what the
   * email holds, so it is made again the same from the email whenever its copy is not at hand.
   */
  async emailAttachment(email: EvidenceRecord, part: string, actor = 'system'): Promise<EvidenceRecord> {
    const existing = this.attachmentOf(email, part);
    if (existing) {
      await this.ensure(existing);
      return existing;
    }
    await this.ensure(email);
    const found = await this.unpacked(email, part);
    return this.derive(email, found.data, {
      method: 'email-attachment',
      engine: EMAIL_ENGINE,
      actor,
      ending: found.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_'),
      fileRef: `derived:${email.id}:email-attachment:${part}`,
      from: { part },
      logged: { engine: EMAIL_ENGINE, attachment: found.name, part, contentType: found.contentType },
    });
  }

  /** Whether a document is read as a ZIP archive: by its name, as every reader is chosen. */
  isArchive(rec: Pick<EvidenceRecord, 'name'>): boolean {
    return ARCHIVE_EXT.has(path.extname(rec.name).toLowerCase());
  }

  /** How deep an archive is: 1 for one in a folder, one more for each archive it was unpacked from. */
  archiveDepth(rec: EvidenceRecord): number {
    let depth = 1;
    const seen = new Set<string>();
    for (let at = rec; isArchiveEntry(at) && !seen.has(at.id); depth++) {
      seen.add(at.id);
      const parent = this.parentOf(at);
      if (!parent) break;
      at = parent;
    }
    return depth;
  }

  /** The file of an archive already unpacked, by its path inside the archive as the archive gives it. */
  archiveEntryOf(archive: Pick<EvidenceRecord, 'id'>, entryPath: string): EvidenceRecord | undefined {
    return this.store.db.evidence.find(
      (e) => e.derivedFrom?.evidenceId === archive.id && isArchiveEntry(e) && e.derivedFrom.part === entryPath,
    );
  }

  /** Every file unpacked from an archive, in the archive's order. */
  entriesOf(archive: Pick<EvidenceRecord, 'id'>): EvidenceRecord[] {
    return this.store.db.evidence.filter((e) => e.derivedFrom?.evidenceId === archive.id && isArchiveEntry(e));
  }

  /**
   * A file of an archive, as it is unpacked while the archive is read, kept as a document of its own linked to the
   * archive: named by its path inside the archive (made safe; the path is never used to write anything), filed under
   * the archive's path, with its own fingerprint and an audit entry. A file unpacked before is found by the archive and
   * its path and given back, its copy put back if it was gone, so reading an archive again makes no second record.
   */
  private keepArchiveEntry(archive: EvidenceRecord, entry: ListedEntry, data: Buffer): EvidenceRecord {
    const existing = this.archiveEntryOf(archive, entry.path);
    if (existing) {
      if (!this.hasCopy(existing) && sha256Hex(data) === existing.sha256) this.putBytes(existing.sha256, data, true);
      return existing;
    }
    const name = entryName(entry.path);
    return this.derive(archive, data, {
      method: 'archive-entry',
      engine: ZIP_ENGINE,
      // The app unpacks it as it reads the archive; the record names whoever acquired the archive.
      actor: 'system',
      acquiredBy: archive.acquiredBy,
      name,
      path: `${archive.path}/${name}`,
      ending: '',
      fileRef: `derived:${archive.id}:archive-entry:${entry.path}`,
      from: { part: entry.path },
      logged: {
        engine: ZIP_ENGINE,
        entry: entry.path,
        ...(entry.modified ? { modified: entry.modified } : {}),
        crc32: entry.crc.toString(16).padStart(8, '0'),
      },
    });
  }

  /**
   * Attachment "m.a" of an email, taken from it: from its bytes, or for an Outlook data file from its copy on disk,
   * found by where its reading says the message is, and only that attachment read. The copy is held while it is read.
   */
  private async unpacked(email: EvidenceRecord, part: string) {
    if (!isOutlookDataFile(email.name)) return unpackAttachment(email, this.readVerified(email), part);
    const { pstAttachment } = await import('./email/pst');
    const at = readJson<MailboxListing | null>(this.mailboxFile(email), null)?.at?.[Number(part.split('.')[0])];
    this.hold(email, true);
    try {
      return await pstAttachment(await this.verifiedPath(email), email.name, part, at);
    } finally {
      this.hold(email, false);
    }
  }

  /** Where what an Outlook data file's reading lists beside its text is kept (`MailboxListing`), beside its copy. */
  private mailboxFile(rec: EvidenceRecord): string {
    return `${this.blobPath(rec.sha256)}.mailbox.json`;
  }

  /**
   * The attachments of each message of an Outlook data file, by message, as its reading listed them, and where each
   * message is in the file. The file is read for them when they are not kept here (as its text is).
   */
  async mailboxListing(rec: EvidenceRecord): Promise<{ attachments: PstListedAttachment[][]; at: PstLocator[] }> {
    const kept = () => readJson<MailboxListing | null>(this.mailboxFile(rec), null);
    if (kept()?.v === 1) return kept()!;
    await this.textAsRead(rec);
    if (kept()?.v !== 1) {
      // Its text was kept without the listing: it is read again, once, for both.
      const again = this.readText(rec).finally(() => this.reading.delete(rec.id));
      this.reading.set(rec.id, again);
      await again;
    }
    return kept() ?? { attachments: [], at: [] };
  }

  /**
   * An Outlook data file read as a mailbox, from its copy on disk, whatever its size: its copy is never read into
   * memory. What the reading lists beside the text (each message's attachments, and where each is) is kept beside
   * the copy. `pstLimits` replaces the reader's caps in tests.
   */
  private async readOutlookFile(rec: EvidenceRecord, onProgress: (done: number, total: number) => void) {
    const { readPst } = await import('./email/pst');
    this.hold(rec, true);
    try {
      const read = await readPst(await this.verifiedPath(rec), rec.name, {
        onProgress,
        ...(this.pstLimits ? { limits: this.pstLimits } : {}),
      });
      const listing: MailboxListing = { v: 1, attachments: read.attachments, at: read.at };
      atomicWrite(this.mailboxFile(rec), JSON.stringify(listing));
      return { unit: read.unit, pages: read.pages };
    } finally {
      this.hold(rec, false);
    }
  }

  /** Every part cut from a file, in page order. */
  partsOf(file: Pick<EvidenceRecord, 'id'>): EvidenceRecord[] {
    return partsOfFile(this.store.db.evidence, file.id);
  }

  /** What a part is cut from: the file, and the pages of it the part holds; undefined for anything that is not a part. */
  partOf(rec: EvidenceRecord): { parent: EvidenceRecord; from: number; to: number } | undefined {
    const pages = rec.derivedFrom?.method === 'split-pdf' ? rec.derivedFrom.pages : undefined;
    const parent = pages ? this.parentOf(rec) : undefined;
    return parent && pages ? { parent, from: pages[0], to: pages[1] } : undefined;
  }

  /**
   * Some pages of a PDF made into a document of its own, linked to the PDF: its pages copied as they are, so the same
   * pages always give the same bytes and a part lost from this computer is cut again with the same fingerprint. Its
   * name is the title; the title is not written into the PDF, so a part renamed later is still the same file. The
   * same pages cut twice give the first part back unchanged, whatever title is asked for the second time (a part is
   * named afterwards with a label, as any document is). Only an original PDF, not encrypted, and not pages that
   * overlap a part already cut from other pages or the page CiteSeal appends to exports. The file's text is read
   * first if it has not been (once), so that its pages can be checked.
   */
  async addPart(
    parent: EvidenceRecord,
    from: number,
    to: number,
    title: string,
    actor = 'system',
    proposedBy: PartProposer = 'person',
  ): Promise<EvidenceRecord> {
    return (await this.addParts(parent, [{ from, to, title, proposedBy }], actor))[0];
  }

  /**
   * Several parts of one PDF at once, in the order given. Every range is checked before any is made, so a refusal
   * leaves nothing half done; ranges may not overlap one another. A range made already is returned as it is.
   */
  async addParts(
    parent: EvidenceRecord,
    parts: { from: number; to: number; title: string; proposedBy?: PartProposer; titleReadBy?: string }[],
    actor = 'system',
  ): Promise<EvidenceRecord[]> {
    const same = (p: EvidenceRecord, from: number, to: number) =>
      p.derivedFrom!.pages![0] === from && p.derivedFrom!.pages![1] === to;
    const todo = parts.filter((x) => !this.partsOf(parent).some((p) => same(p, x.from, x.to)));
    if (todo.length > 0) {
      const { open, text } = await this.readyToSplit(parent);
      const asked = [...todo].sort((a, b) => a.from - b.from);
      for (const [i, x] of asked.entries()) {
        const { from, to } = x;
        if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > open.pages)
          throw new Error(`Pages ${from} to ${to} are not within the ${open.pages} pages of "${parent.name}".`);
        const next = asked[i + 1];
        if (next && next.from <= to)
          throw new Error(
            `Pages ${from} to ${to} overlap pages ${next.from} to ${next.to}. Parts may not share a page.`,
          );
        const overlapping = this.partsOf(parent).find(
          (p) => p.derivedFrom!.pages![0] <= to && p.derivedFrom!.pages![1] >= from,
        );
        if (overlapping) {
          const [a, b] = overlapping.derivedFrom!.pages!;
          throw new Error(
            `Pages ${from} to ${to} overlap "${overlapping.name}", already made from pages ${a} to ${b}. Split pages that are in no part.`,
          );
        }
        const appended = text.pages.findIndex((page, k) => k + 1 >= from && k + 1 <= to && isExportPage(page));
        if (appended >= 0)
          throw new Error(
            `Page ${appended + 1} is the page CiteSeal added when the file was exported with comments, not part of any document. Leave it out of the range.`,
          );
      }
      const out = new Map<string, EvidenceRecord>();
      for (const x of todo) {
        const range = `${x.from}-${x.to}`;
        const record = this.derive(parent, await open.cut(x.from, x.to), {
          method: 'split-pdf',
          engine: SPLIT_ENGINE,
          actor,
          name: partName(x.title, x.from, x.to),
          ending: `pages-${range}.pdf`,
          fileRef: `derived:${parent.id}:split-pdf:${range}`,
          from: { part: range, pages: [x.from, x.to], proposedBy: x.proposedBy ?? 'person' },
          logged: {
            engine: SPLIT_ENGINE,
            part: range,
            pages: [x.from, x.to],
            title: x.title.trim(),
            proposedBy: x.proposedBy ?? 'person',
            ...(x.titleReadBy ? { titleReadBy: x.titleReadBy } : {}),
          },
        });
        // The reading of its pages is kept with it, so it opens without the file being at hand or read again.
        this.keepPartReading(record, parent, x.from, textOfPages(text, x.from, x.to));
        out.set(range, record);
      }
      return Promise.all(
        parts.map(async (x) => {
          const made = out.get(`${x.from}-${x.to}`);
          if (made) return made;
          const existing = this.partsOf(parent).find((p) => same(p, x.from, x.to))!;
          await this.ensure(existing);
          return existing;
        }),
      );
    }
    return Promise.all(
      parts.map(async (x) => {
        const existing = this.partsOf(parent).find((p) => same(p, x.from, x.to))!;
        await this.ensure(existing);
        return existing;
      }),
    );
  }

  /** The PDF opened for cutting, and its text (read now if it has not been), after the checks on the file itself. */
  private async readyToSplit(
    parent: EvidenceRecord,
  ): Promise<{ open: Awaited<ReturnType<typeof openForSplit>>; text: ExtractedText }> {
    if (parent.derivedFrom)
      throw new Error(
        `"${parent.name}" is itself a copy the app made, so it is not split. Split the original it was made from.`,
      );
    await this.ensure(parent);
    const bytes = this.readVerified(parent);
    if (!looksLikePdf(bytes)) throw new Error(`"${parent.name}" is not a PDF, so it cannot be split into parts.`);
    let open: Awaited<ReturnType<typeof openForSplit>>;
    try {
      open = await openForSplit(bytes);
    } catch (err) {
      if (err instanceof EncryptedPdf)
        throw new Error(
          `"${parent.name}" is encrypted, so its pages cannot be copied out faithfully. Save an unencrypted copy of it and add that to the folder.`,
          { cause: err },
        );
      throw err;
    }
    return { open, text: await this.text(parent) };
  }

  pictureCopyOf(rec: EvidenceRecord): EvidenceRecord | undefined {
    return this.store.db.evidence.find(
      (e) => e.derivedFrom?.evidenceId === rec.id && e.derivedFrom.method === 'picture-copy',
    );
  }

  /**
   * The PNG copy of a HEIC photograph's main picture, made the first time it is needed and recorded as a
   * document of its own. The decoding is exact and the PNG is written the same way every time, so a copy
   * made on another computer has the same fingerprint.
   */
  async pictureCopy(parent: EvidenceRecord, actor = 'system'): Promise<EvidenceRecord> {
    const existing = this.pictureCopyOf(parent);
    if (existing) {
      await this.ensure(existing);
      return existing;
    }
    await this.ensure(parent);
    const made = await heicToPng(this.readVerified(parent));
    return this.derive(parent, made.png, {
      method: 'picture-copy',
      engine: HEIC_ENGINE,
      actor,
      ending: 'png',
      fileRef: `derived:${parent.id}:picture-copy`,
      logged: { engine: HEIC_ENGINE, width: made.width, height: made.height, picturesInFile: made.pictures },
    });
  }

  /** Where the verified copy of a document is on this computer, for something that reads it a piece at a time. */
  fileOf(rec: EvidenceRecord, verified?: Buffer): string {
    // Given the bytes readVerified just returned, the copy is not read and hashed a second time for the same use.
    if (!verified) this.readVerified(rec);
    return this.blobPath(rec.sha256);
  }

  parentOf(rec: EvidenceRecord): EvidenceRecord | undefined {
    return rec.derivedFrom && rec.derivedFrom.evidenceId !== NO_PARENT
      ? this.store.db.evidence.find((e) => e.id === rec.derivedFrom!.evidenceId)
      : undefined;
  }

  /**
   * The plain-text version made from a document by the recognizer in use now, when there is one: the one of its
   * latest reading, or else the latest made. A document read again under other settings, or read again and read
   * otherwise, has one version for each reading; this is the one that matches what `text` returns.
   */
  textVersionOf(rec: EvidenceRecord): EvidenceRecord | undefined {
    const mine = this.textVersionsOf(rec).filter((e) => e.derivedFrom?.engine === this.ocrEngine);
    const latest = this.store.db.evidence.find((e) => e.id === rec.id)?.readingSha256 ?? rec.readingSha256;
    return mine.find((e) => e.sha256 === latest) ?? mine.at(-1);
  }

  /**
   * The text version that is a document's reading when none is kept on this computer: the one of its latest reading,
   * else the one made by the recognizer in use now, else the latest made by any. Undefined when it has none.
   */
  private readingVersion(rec: EvidenceRecord): EvidenceRecord | undefined {
    const all = this.textVersionsOf(rec);
    const latest = this.store.db.evidence.find((e) => e.id === rec.id)?.readingSha256 ?? rec.readingSha256;
    return all.find((e) => e.sha256 === latest) ?? this.textVersionOf(rec) ?? all.at(-1);
  }

  /** Every plain-text version made from a document, the earliest first, whichever recognizer and settings made it. */
  textVersionsOf(rec: EvidenceRecord): EvidenceRecord[] {
    return this.store.db.evidence.filter(
      (e) => e.derivedFrom?.evidenceId === rec.id && e.derivedFrom.method === 'ocr-text',
    );
  }

  /**
   * A document read by OCR gets a plain-text version, stored and hashed as evidence of its own and
   * linked to the original. Its content depends only on the original and the recognizer, so two
   * computers produce the same file. A document read again with another recognizer or other settings
   * gets a new version; the earlier one stays on record, and reads as the text it was made of.
   */
  private ensureTextVersion(
    rec: EvidenceRecord,
    text: ExtractedText,
    found?: { words?: Record<number, ScanWord[][]>; grids?: Record<number, PageTable[]> },
  ): void {
    if (!standsAlone(rec) || !text.ocr || Object.keys(text.ocr).length === 0) return;
    const bytes = this.textVersionBytes(rec, text);
    const sha256 = sha256Hex(bytes);
    const positionsFor = (versionSha: string) => this.keepPositions(versionSha, text, found);
    const existing = this.textVersionOf(rec);
    const same = this.textVersionsOf(rec).find((e) => e.derivedFrom?.engine === this.ocrEngine && e.sha256 === sha256);
    if (same) {
      // Its copy was lost and the text read again came out the same: keep it this time.
      if (!this.hasCopy(same)) this.putBytes(sha256, bytes, true);
      // Made before positions were kept with it, or they were not had: they are now, on record for teammates too.
      const positions = same.positions ? null : positionsFor(same.sha256);
      if (positions) {
        same.positions = positions;
        this.store.save();
        this.audit.append({
          actor: 'system',
          projectId: same.projectId,
          action: 'evidence.positions',
          detail: { evidenceId: same.id, name: same.name, sha256: positions.sha256, size: positions.size },
        });
        this.onPositions?.(same);
      }
      return;
    }
    // Read by this recognizer before: a new version only when a person asked for it to be read again and it read
    // otherwise, which is then its reading. The earlier one stays on record.
    if (existing && !this.freshReading.has(rec.id)) return;
    // Always kept, like the app's other copies: OCR does not always read a page the same way twice
    // (a newer recognizer, a different machine), so it cannot be relied on to make this exact text again.
    // The first version made by a recognizer is told apart from later ones by a short hash of its name.
    const made = sha256Hex(Buffer.from(this.ocrEngine)).slice(0, 8) + (existing ? `:${sha256.slice(0, 8)}` : '');
    const positions = positionsFor(sha256);
    this.derive(rec, bytes, {
      method: 'ocr-text',
      engine: this.ocrEngine,
      actor: 'system',
      acquiredBy: rec.acquiredBy,
      ending: 'ocr.txt',
      fileRef: `derived:${rec.id}:ocr-text:${made}`,
      logged: { engine: this.ocrEngine, causedBy: rec.acquiredBy },
      ...(positions ? { extra: { positions } } : {}),
    });
  }

  /**
   * Keeps with a text version where each word sits on the pages read by text recognition, and the tables found there,
   * as a file of its own (gzipped JSON), for the version of that SHA-256. Its SHA-256 and size, to record on the
   * version; null when no words were found to keep.
   */
  private keepPositions(
    versionSha: string,
    text: ExtractedText,
    found?: { words?: Record<number, ScanWord[][]>; grids?: Record<number, PageTable[]> },
  ): { sha256: string; size: number } | null {
    const words = Object.fromEntries(
      Object.entries(found?.words ?? {}).map(([page, lines]) => [
        page,
        lines.map((line) => line.map((w) => ({ ...w, x0: at4(w.x0), y0: at4(w.y0), x1: at4(w.x1), y1: at4(w.y1) }))),
      ]),
    );
    if (Object.keys(words).length === 0) return null;
    const held: Positions = {
      v: 1,
      textVersion: versionSha,
      words,
      grids: found?.grids ?? {},
      ...(text.tables ? { tables: text.tables } : {}),
    };
    const bytes = zlib.gzipSync(Buffer.from(JSON.stringify(held)), { level: 9 });
    const sha256 = sha256Hex(bytes);
    this.putBytes(sha256, bytes, true);
    return { sha256, size: bytes.length };
  }

  /** The bytes of a text version's positions file, when it is held on this computer. */
  positionsBytes(version: EvidenceRecord): Buffer | null {
    const want = version.positions;
    if (!want) return null;
    const file = path.join(this.dir, want.sha256);
    if (!fs.existsSync(file)) return null;
    const bytes = fs.readFileSync(file);
    return sha256Hex(bytes) === want.sha256 ? bytes : null;
  }

  /**
   * A text version's positions file, from this computer or else from beside it in the project's folder, checked
   * against the SHA-256 on the version and that it is the one made with it. Null when there is none to be had.
   */
  private async positionsOf(version: EvidenceRecord): Promise<Positions | null> {
    const want = version.positions;
    if (!want) return null;
    let bytes = this.positionsBytes(version);
    if (!bytes && this.fetchPositions) {
      const fetched = await this.fetchPositions(version).catch(() => null);
      if (fetched && sha256Hex(fetched) === want.sha256) {
        this.putBytes(want.sha256, fetched, true);
        bytes = fetched;
      }
    }
    if (!bytes) return null;
    try {
      const held = JSON.parse(zlib.gunzipSync(bytes).toString('utf8')) as Positions;
      return held.v === 1 && held.textVersion === version.sha256 ? held : null;
    } catch {
      return null;
    }
  }

  /**
   * The bytes of a text version. A text version made again must come out byte for byte the same as
   * the one on record, so not a character of what is written here may change, its spelling included.
   * What is added for a page whose own text was set aside comes after the page, and only on such pages: a page with
   * nothing set aside is written exactly as it always was.
   */
  private textVersionBytes(rec: EvidenceRecord, text: ExtractedText): Buffer {
    const F = TEXT_VERSION_FORMAT_V1;
    const body = text.pages
      .map((page, i) => {
        const where = text.times ? F.whereTimed(text.unit, i + 1, text.times[i]) : F.where(text.unit, i + 1);
        const how = text.ocr![i + 1] !== undefined ? F.howOcr(text.ocr![i + 1]) : F.howFile;
        const aside = text.own?.[i + 1];
        const setAside = aside ? F.setAside(text.unit, i + 1, aside.reasons, aside.text) : '';
        return `--- ${where} (${how}) ---\n${page}${setAside}`;
      })
      .join('\n\n');
    return Buffer.from(F.header(rec.name, rec.sha256, this.ocrEngine) + `\n\n${body}\n`);
  }

  /**
   * Read the stored bytes, re-hashing them so silent corruption or tampering is caught on every use. A record larger
   * than the in-memory limit is refused (`TooLargeForMemory`): it is read from disk, through `verifiedPath`.
   */
  readVerified(rec: EvidenceRecord): Buffer {
    if (rec.size > this.limits.inMemory)
      // Code that reads a file this large reads it from disk, through verifiedPath.
      throw new TooLargeForMemory(tooLargeText(rec.name, rec.size, this.limits.inMemory));
    if (!this.hasCopy(rec)) {
      throw new Error(
        `"${rec.name}" is not held on this computer at the moment. Open it with open_document to read it again from its source.`,
      );
    }
    const bytes = fs.readFileSync(this.blobPath(rec.sha256));
    if (sha256Hex(bytes) !== rec.sha256) {
      throw new IntegrityError(`Stored copy of "${rec.name}" no longer matches its recorded SHA-256 ${rec.sha256}.`);
    }
    return bytes;
  }

  /**
   * Where the copy of a document is on this computer, once its SHA-256 has been checked: for a reader that works from
   * the file on disk, opening it by path and reading what it needs where it needs it, so that a file of any size (a
   * 20 GB mailbox, say) is never read into memory. Like `readVerified`, it needs the copy at hand: call `ensure` first,
   * and `hold` the document for as long as it is being read, or a working copy may be let go under the reader.
   *
   * The copy is hashed from disk a piece at a time, and the check is remembered for as long as the file stays exactly
   * as it was then (`fileStamp`: the same file, size, modification and change times), so a large file is hashed once
   * while it is in use rather than at every read; any change to the file, a working copy fetched again included, has
   * it hashed again. A copy that does not match its recorded SHA-256 is an `IntegrityError`, as from `readVerified`.
   */
  async verifiedPath(rec: EvidenceRecord): Promise<string> {
    if (!this.hasCopy(rec)) {
      throw new Error(
        `"${rec.name}" is not held on this computer at the moment. Open it with open_document to read it again from its source.`,
      );
    }
    const file = this.blobPath(rec.sha256);
    for (;;) {
      if (this.verifiedFiles.get(file) === fileStamp(file)) return file;
      const pending = this.verifying.get(file);
      if (!pending) break;
      // Someone else is hashing this copy now: wait for them, then look again.
      await pending.catch(() => undefined);
    }
    const check = this.verifyFile(rec, file);
    this.verifying.set(file, check);
    try {
      await check;
    } finally {
      this.verifying.delete(file);
    }
    return file;
  }

  /** Hash `file` for `verifiedPath`, and remember that it matched if it did and did not change while being hashed. */
  private async verifyFile(rec: EvidenceRecord, file: string): Promise<void> {
    this.verifiedFiles.delete(file);
    const before = fileStamp(file);
    const sha256 = await sha256OfFile(file);
    if (sha256 !== rec.sha256)
      throw new IntegrityError(`Stored copy of "${rec.name}" no longer matches its recorded SHA-256 ${rec.sha256}.`);
    if (before !== null && before === fileStamp(file)) this.verifiedFiles.set(file, before);
  }

  /**
   * A record's file, as the account connected here finds it: by the id it was recorded with, else (Dropbox, whose
   * members may each know a shared file by another id and keep the shared folder elsewhere) by where it is inside
   * the project's folder. Whichever is found is checked against the recorded SHA-256 before it is used.
   */
  private async statAgain(rec: EvidenceRecord, found: { connector: Connector; source?: Source }): Promise<CloudEntry> {
    try {
      return await found.connector.stat(rec.fileRef);
    } catch (err) {
      // Only a folder in a Dropbox shared folder (anchored) is looked for by place: elsewhere an id is an id.
      const root = found.source?.root;
      const anchor = found.source?.anchor;
      if (!(err instanceof CloudApiError && [404, 409].includes(err.status)) || !root || !anchor) throw err;
      const inside = rec.inFolder ?? inFolderOf(rec.path, { ...root, path: anchor.seenAt });
      if (inside === undefined) throw err;
      const there = `${root.path.replace(/\/+$/, '')}${inside}`;
      return found.connector.stat(there);
    }
  }

  async acquire(args: {
    projectId: string;
    source: Source;
    connector: Connector;
    fileRef: string;
    actor: string;
    /**
     * The app reads the file itself, in the background, for this person (the automated checks reading a folder): the
     * log names the app as the actor and this person as who it was done for. The record still says `actor` acquired it.
     */
    forUser?: { id: string; name: string };
  }): Promise<EvidenceRecord> {
    const { projectId, source, connector, fileRef, actor, forUser } = args;
    const logActor = forUser ? 'system' : actor;
    const onBehalf = forUser ? { userId: forUser.id, userName: forUser.name } : {};
    if (source.unreachable) throw new Error(`This folder cannot be opened on this computer. ${source.unreachable}`);
    let entry = await connector.stat(fileRef);
    if (entry.kind !== 'file') throw new Error('That reference is a folder, not a file.');
    if (!connector.within(entry, source.root)) {
      throw new OutOfScopeError(`"${entry.path}" is outside the folder this source is limited to.`);
    }
    // A cloud file is streamed to disk as it is downloaded, whatever its size, when the connector reads a piece at a
    // time, so the download is never held whole in memory. A folder on this computer is read whole up to the in-memory
    // limit; over it, only a kind read from disk is acquired, streamed.
    const route = acquisitionRoute(entry.name, entry.size, this.limits);
    if (route === 'refuse') throw new Error(refusalText(entry.name, entry.size, this.limits));

    // Same file at the same provider version: reuse the stored copy after re-verifying it.
    const existing = this.store.db.evidence.find(
      (e) =>
        e.projectId === projectId &&
        e.sourceId === source.id &&
        e.fileRef === fileRef &&
        e.version !== null &&
        e.version === (entry.version ?? null),
    );
    // Someone else's record of the same version is not reused: an independent acquisition that
    // hashes differently is exactly what the hash-conflict check is there to catch.
    if (existing && existing.acquiredBy.replace(/^agent:/, '') === actor.replace(/^agent:/, '')) {
      try {
        await this.ensure(existing);
        if (existing.size > this.limits.inMemory) await this.verifiedPath(existing);
        else this.readVerified(existing);
        return existing;
      } catch (err) {
        if (!(err instanceof IntegrityError)) throw err;
        // Same version label, different bytes: fall through and record what is there now.
      }
    }

    const streamed = route === 'stream' || (source.provider !== 'local' && Boolean(connector.downloadStream));
    const kept = streamed
      ? await this.acquireStreamed(
          connector,
          entry,
          fileRef,
          route === 'stream' ? this.limits.large : this.limits.inMemory,
        )
      : await this.acquireInMemory(connector, entry, fileRef);
    entry = kept.entry;
    const { sha256, size, verified } = kept;
    if (verified === false) {
      this.audit.append({
        actor: logActor,
        projectId,
        action: 'evidence.integrity_failure',
        detail: { provider: source.provider, path: entry.path, providerHash: entry.providerHash, ...onBehalf },
      });
      // A folder on this computer reports no hash of its own: the app hashes the file when it lists it and again
      // when it reads it, so a mismatch means the file changed while it was being read.
      throw new IntegrityError(
        source.provider === 'local'
          ? `"${entry.name}" changed while it was being read: it did not read the same twice in a row. Try again once nothing is writing to it.`
          : `Downloaded bytes for "${entry.name}" do not match the hash ${source.provider} reports.`,
      );
    }

    const rec: EvidenceRecord = {
      id: newId('ev'),
      projectId,
      sourceId: source.id,
      provider: source.provider,
      fileRef,
      name: entry.name,
      path: entry.path,
      ...(inFolderOf(entry.path, source.root) !== undefined ? { inFolder: inFolderOf(entry.path, source.root) } : {}),
      version: entry.version ?? null,
      size,
      sha256,
      providerHash: entry.providerHash ?? null,
      providerHashVerified: verified,
      modifiedAt: entry.modifiedAt ?? null,
      acquiredAt: now(),
      acquiredBy: actor,
    };
    this.store.db.evidence.push(rec);
    this.store.save();
    this.audit.append({
      actor: logActor,
      projectId,
      action: 'evidence.acquire',
      detail: {
        evidenceId: rec.id,
        provider: rec.provider,
        path: rec.path,
        version: rec.version,
        size: rec.size,
        sha256,
        providerHash: rec.providerHash,
        providerHashVerified: verified,
        ...onBehalf,
      },
    });
    this.onAcquire?.(rec);
    return rec;
  }

  /**
   * A file up to the in-memory limit from a folder on this computer, or from a connector that cannot read a piece at a
   * time: downloaded whole, hashed and checked against the source's own hash; if that does not match, the file may have
   * changed between stat and download, so it is looked at and downloaded once more. Kept (`putBytes`) only when it
   * matched or there was nothing to match. `entry` is the one last looked at.
   */
  private async acquireInMemory(
    connector: Connector,
    entry: CloudEntry,
    fileRef: string,
  ): Promise<{ entry: CloudEntry; sha256: string; size: number; verified: boolean | null }> {
    let bytes = await connector.download(entry);
    let verified = this.checkProviderHash(connector, entry.providerHash, bytes);
    if (verified === false) {
      entry = await connector.stat(fileRef);
      bytes = await connector.download(entry);
      verified = this.checkProviderHash(connector, entry.providerHash, bytes);
    }
    const sha256 = sha256Hex(bytes);
    if (verified !== false) this.putBytes(sha256, bytes, this.keepCopies?.() ?? true);
    return { entry, sha256, size: bytes.length, verified };
  }

  /**
   * The same, streamed to disk (`streamIn`) and looked at again the same way: a file too large for memory, or any file
   * from a cloud connector that reads a piece at a time. `cap` is the most bytes it may send (see `streamIn`).
   */
  private async acquireStreamed(
    connector: Connector,
    entry: CloudEntry,
    fileRef: string,
    cap: number,
  ): Promise<{ entry: CloudEntry; sha256: string; size: number; verified: boolean | null }> {
    const keep = this.keepCopies?.() ?? true;
    let got = await this.streamIn(connector, entry, { keep, providerHash: entry.providerHash, cap });
    if (got.verified === false) {
      entry = await connector.stat(fileRef);
      got = await this.streamIn(connector, entry, { keep, providerHash: entry.providerHash, cap });
    }
    return { entry, sha256: got.sha256, size: got.size, verified: got.verified };
  }

  private checkProviderHash(
    connector: Connector,
    providerHash: { algo: string; value: string } | undefined,
    bytes: Buffer,
  ): boolean | null {
    if (!providerHash) return null;
    const ours = connector.recomputeHash(providerHash.algo, bytes);
    return ours === null ? null : ours === providerHash.value;
  }

  /**
   * The text already read from a project's documents in the given sources, latest version of each
   * file only. Nothing is fetched or read again: a document whose text was never read is left out.
   * For search, which only points at pages; opening one still checks its bytes.
   */
  textsOnRecord(projectId: string, sourceIds: Set<string>): { rec: EvidenceRecord; text: ExtractedText }[] {
    const latest = new Map<string, EvidenceRecord>();
    for (const e of this.store.db.evidence) {
      if (e.projectId !== projectId || e.derivedFrom || !sourceIds.has(e.sourceId)) continue;
      const k = `${e.sourceId}:${e.fileRef}`;
      const had = latest.get(k);
      if (!had || had.acquiredAt < e.acquiredAt) latest.set(k, e);
    }
    const out: { rec: EvidenceRecord; text: ExtractedText }[] = [];
    for (const rec of latest.values()) {
      const cached = this.cachedText(rec, true);
      if (cached?.pages?.length)
        out.push({ rec, text: { unit: cached.unit, pages: cached.pages, ...(cached.ocr ? { ocr: cached.ocr } : {}) } });
    }
    return out;
  }

  private textCacheFile(rec: EvidenceRecord): string {
    return `${this.blobPath(rec.sha256)}.text.json`;
  }

  /** The last few text caches parsed, by file, with the file's inode, mtime and size (a rewrite renames a new file into place): a part asks for its volume's every page. */
  private parsedText = new Map<string, { ino: number; mtimeMs: number; size: number; value: CachedText | null }>();

  /** A text cache file parsed, or null when there is none; parsed again only when the file has changed. */
  private readTextCache(file: string): CachedText | null {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch {
      this.parsedText.delete(file);
      return null;
    }
    const hit = this.parsedText.get(file);
    if (hit && hit.ino === stat.ino && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.value;
    const value = readJson<CachedText | null>(file, null);
    this.parsedText.delete(file);
    this.parsedText.set(file, { ino: stat.ino, mtimeMs: stat.mtimeMs, size: stat.size, value });
    if (this.parsedText.size > PARSED_TEXT_CACHE_MAX) this.parsedText.delete(this.parsedText.keys().next().value!);
    return value;
  }

  /** The text kept beside a document (see `cachedBase`), with the tables a person dismissed written as lines. */
  private cachedText(rec: EvidenceRecord, anyVersion = false): ExtractedText | null {
    const base = this.cachedBase(rec, anyVersion);
    return base ? this.withDismissals(rec, base) : null;
  }

  /**
   * The text kept beside a document's copy, if it was read by the way of reading in use now. v2
   * added OCR; older entries may hold empty pages for scans. v3 also reads PDF pages that are scans
   * with a short digital stamp on them, so a PDF's v2 text is not taken. v4 reads a Word .docx with its tracked
   * changes, hidden text, notes, headers and comments, so a .docx's earlier text is not taken. `anyVersion` takes
   * whatever is there, for search, which only points at pages.
   */
  private cachedBase(rec: EvidenceRecord, anyVersion = false): ExtractedText | null {
    const cached = this.readTextCache(this.textCacheFile(rec));
    if (!cached) return null;
    const ext = path.extname(rec.name).toLowerCase();
    // Text a recognizer read is taken only if it was this recognizer, with these settings, that read it.
    const read = cached.ocr !== undefined && Object.keys(cached.ocr).length > 0;
    const current =
      (cached.v ?? 0) >= (TEXT_READ_SINCE[ext] ?? 2) &&
      (READER[ext] === undefined || cached.reader === READER[ext]) &&
      path.extname(cached.name ?? '').toLowerCase() === ext &&
      (!read || cached.engine === this.ocrEngine || cached.fromVersion === true);
    if (!current && !anyVersion) return null;
    return {
      unit: cached.unit,
      pages: cached.pages,
      ...(cached.ocr ? { ocr: cached.ocr } : {}),
      ...(cached.own ? { own: cached.own } : {}),
      ...(cached.unread ? { unread: cached.unread } : {}),
      ...(cached.times ? { times: cached.times } : {}),
      ...(cached.tables ? { tables: cached.tables } : {}),
    };
  }

  /**
   * Whether `password` opens a document that was saved with a password to open. The document itself is asked, never
   * the text kept from an earlier reading of it.
   */
  async opensWith(rec: EvidenceRecord, password: string): Promise<boolean> {
    await this.ensure(rec);
    return passwordOpens(this.readVerified(rec), password);
  }

  /** Extracted text is derived from the verified bytes and cached beside them. */
  async text(rec: EvidenceRecord): Promise<ExtractedText> {
    return this.withDismissals(rec, await this.textAsRead(rec));
  }

  /**
   * A document's text as it was read, before any table a person dismissed is written as lines. What a text version
   * is made of, and what is kept beside a part, is this.
   */
  private async textAsRead(rec: EvidenceRecord): Promise<ExtractedText> {
    // A part holds some pages of its original: its text is the original's reading of those pages, never a reading of
    // its own, so it follows the file when the file is read again. That is so only while the file's reading is already
    // kept here. Otherwise the part opens at once from the slice kept beside it, which is made again whenever the file
    // is read; reading a whole volume to show three of its pages would be a long wait. Only a part with neither (made
    // on another computer and never read here) has the file read.
    const part = this.partOf(rec);
    if (part) {
      await this.ensure(rec);
      if (this.cachedBase(part.parent)) return textOfPages(await this.textAsRead(part.parent), part.from, part.to);
      const kept = this.cachedBase(rec);
      if (kept) return kept;
      // Not kept beside the part yet: the file is read, and what it says of these pages is kept.
      const sliced = textOfPages(await this.textAsRead(part.parent), part.from, part.to);
      this.keepPartReading(rec, part.parent, part.from, sliced);
      return sliced;
    }
    // A text version reads as its original, page for page, once its own copy checks out. A frozen PDF
    // is read as the PDF it is, because its pages are not the original's.
    const parent = rec.derivedFrom?.method === 'ocr-text' ? this.parentOf(rec) : undefined;
    if (parent) {
      await this.ensure(rec);
      const own = this.readVerified(rec);
      // A version made by an earlier way of reading is its own text: the original reads differently now, and a
      // finding that quotes this version is checked against the words it holds, not the words of a later reading.
      if (rec.derivedFrom!.engine !== this.ocrEngine) {
        const earlier = parseTextVersion(own.toString('utf8'));
        if (earlier) return earlier;
      }
      return this.textAsRead(parent);
    }
    // A transcript saved as Markdown is split back into the original's pages; one printed as a PDF is read as the PDF it is.
    if (rec.derivedFrom?.method === 'model-transcript' && !rec.name.toLowerCase().endsWith('.pdf')) {
      await this.ensure(rec);
      return { unit: 'page', pages: transcriptPages(this.readVerified(rec).toString('utf8')) };
    }
    await this.ensure(rec);
    const cached = this.cachedBase(rec);
    if (cached) {
      this.ensureTextVersion(rec, cached);
      return cached;
    }
    // Two asking at once (a helper and the search index, say) share one reading rather than each reading it.
    const under = this.reading.get(rec.id);
    if (under) return under;
    // Nothing kept on this computer (the reading goes with the working copy unless sealed copies are kept), but the
    // text version made of it earlier, kept in the project's folder, is that reading: a document with a text version is
    // read by the recognizer again only when a person asks for it (Read again), never on its own.
    if (!this.freshReading.has(rec.id)) {
      const kept = await this.readingFromVersion(rec);
      if (kept) return kept;
    }
    const read = this.readText(rec).finally(() => this.reading.delete(rec.id));
    this.reading.set(rec.id, read);
    return read;
  }

  /**
   * A document's reading taken from the text version made of it before, by this recognizer with these settings, and
   * kept again beside its copy. Null when there is none, or it cannot be had or read back: the document is read then.
   * The words' places on a scanned page are not in a text version; highlighting words on such a page waits for the
   * page to be read again.
   */
  private async readingFromVersion(rec: EvidenceRecord): Promise<ExtractedText | null> {
    const version = this.readingVersion(rec);
    if (!version || this.partOf(rec)) return null;
    // A table dismissed on it stays a table until the document is read again: dismissing one writes it as lines from
    // the words' places on the page, which a version does not hold.
    try {
      await this.ensure(version);
      const parsed = parseTextVersion(this.readVerified(version).toString('utf8'));
      if (!parsed || parsed.unit !== 'page') return null;
      // Made when the app read at most 300 pages by text recognition: the pages after them that it did not read
      // are listed as such, as a reading kept from then lists them.
      const recognized = Object.keys(parsed.ocr ?? {}).map(Number);
      const unread =
        recognized.length === OLD_OCR_LIMIT && parsed.pages.length > OLD_OCR_LIMIT
          ? parsed.pages.map((_, i) => i + 1).filter((n) => n > Math.max(...recognized) && !(n in (parsed.ocr ?? {})))
          : [];
      // Where its words sit, and its tables, kept with the version: laid beside the copy as a reading lays them.
      const positions = await this.positionsOf(version);
      for (const [page, lines] of Object.entries(positions?.words ?? {}))
        atomicWrite(this.wordsFile(rec, Number(page)), JSON.stringify(lines));
      for (const [page, tables] of Object.entries(positions?.grids ?? {}))
        atomicWrite(this.tablesFile(rec, Number(page)), JSON.stringify(tables));
      if (positions) this.forgetDismissed();
      const read: ExtractedText = {
        ...parsed,
        ...(unread.length > 0 ? { unread } : {}),
        ...(positions?.tables && Object.keys(positions.tables).length > 0 ? { tables: positions.tables } : {}),
      };
      atomicWrite(
        this.textCacheFile(rec),
        JSON.stringify({
          ...read,
          name: rec.name,
          v: TEXT_VERSION,
          engine: version.derivedFrom?.engine ?? this.ocrEngine,
          fromVersion: true,
        }),
      );
      return read;
    } catch {
      return null;
    }
  }

  /** Documents being read again on a person's request, by evidence id: their text versions are not taken for it. */
  private readonly freshReading = new Set<string>();

  /** Documents being read now, by evidence id. */
  private readonly reading = new Map<string, Promise<ExtractedText>>();

  /** What a page shows once dismissed tables are taken out, by document, page and dismissals; forgotten when a reading changes. */
  private readonly dismissedViews = new Map<string, PageView>();

  /** The layouts of a file's pages, by document, for the same. */
  private readonly dismissedLayouts = new Map<string, Map<number, PageLayout>>();

  /** Documents being read again on a person's request, by evidence id. */
  private readonly readingAgain = new Map<string, Promise<ExtractedText>>();

  /**
   * Whether a person can ask for a document to be read again by text recognition: an original, or a file from an
   * archive, that is a PDF, a picture or a HEIC photograph. A copy the app made (a text version, a frozen PDF) is not
   * read; its original is.
   */
  canReadAgain(rec: EvidenceRecord): boolean {
    const ext = path.extname(rec.name).toLowerCase();
    return standsAlone(rec) && (ext === '.pdf' || IMAGE_EXT.has(ext) || HEIF_EXT.has(ext));
  }

  /**
   * Throws away the text and the words kept for a document and reads it again, through the same reading `text` does,
   * so the sidebar lists it while it is read. Two asking at once share one reading. A document read the same way as
   * before gets no new text version (see `ensureTextVersion`).
   */
  readAgain(rec: EvidenceRecord): Promise<ExtractedText> {
    if (!this.canReadAgain(rec)) throw new Error(`"${rec.name}" is not a document that can be read again.`);
    const under = this.reading.get(rec.id) ?? this.readingAgain.get(rec.id);
    if (under) return under;
    // Read by the recognizer, as asked: not taken from the text version made before.
    this.freshReading.add(rec.id);
    const again = (async () => {
      await this.ensure(rec);
      this.discardKeptText(rec);
      return this.text(rec);
    })().finally(() => {
      this.readingAgain.delete(rec.id);
      this.freshReading.delete(rec.id);
    });
    this.readingAgain.set(rec.id, again);
    return again;
  }

  /** Removes the pages the recognizer read that were kept one by one while a document was being read. */
  private dropKeptPages(rec: EvidenceRecord): void {
    const file = this.blobPath(rec.sha256);
    const prefix = `${path.basename(file)}.ocr-page-`;
    let names: string[];
    try {
      names = fs.readdirSync(path.dirname(file));
    } catch {
      return;
    }
    for (const name of names)
      if (name.startsWith(prefix)) fs.rmSync(path.join(path.dirname(file), name), { force: true });
  }

  /** Removes the text kept beside a document's copy, and the words and tables kept for each of its pages. */
  private discardKeptText(rec: EvidenceRecord): void {
    const file = this.blobPath(rec.sha256);
    const kept = [
      `${path.basename(file)}.scan-words-`,
      `${path.basename(file)}.scan-tables-`,
      `${path.basename(file)}.ocr-page-`,
    ];
    fs.rmSync(this.textCacheFile(rec), { force: true });
    this.forgetDismissed();
    for (const name of fs.readdirSync(path.dirname(file)))
      if (kept.some((k) => name.startsWith(k))) fs.rmSync(path.join(path.dirname(file), name), { force: true });
  }

  /** Reads a document's text from its bytes, and caches it. */
  private async readText(rec: EvidenceRecord): Promise<ExtractedText> {
    // A HEIC photograph is read through its PNG copy: the same pixels, in a format the recognizer takes.
    const heic = this.isHeicPhoto(rec) ? await this.pictureCopy(rec) : null;
    // A document saved with a password to open is tried with the project's kept passwords it has not refused yet.
    const refused = this.refused.get(rec.sha256);
    const passwords = (this.passwords?.(rec) ?? []).filter((p) => !refused?.has(p));
    const tell = (job: OcrJob) => this.onOcrJob?.({ ...job });
    // An Outlook data file is read from its copy on disk, never into memory; its reading is shown as one of messages.
    const outlook = isOutlookDataFile(rec.name);
    const onOcr = (done: number, total: number) => {
      const job: OcrJob = this.ocrJobs.get(rec.id) ?? {
        id: `ocr:${rec.id}`,
        projectId: rec.projectId,
        evidenceId: rec.id,
        name: rec.name,
        stage: 'reading',
        done: 0,
        total,
        startedAt: new Date().toISOString(),
        ...(outlook ? { counting: 'messages' as const } : {}),
      };
      job.done = done;
      job.total = total;
      this.ocrJobs.set(rec.id, job);
      tell(job);
    };
    // Each page the recognizer reads is kept as it is read, under the recognizer's name and this way of reading, so a
    // long scan whose reading stopped (the app closed, a page failed) goes on from there the next time it is opened.
    const keptRun = sha256Hex(`${this.ocrEngine}\n${TEXT_VERSION}`).slice(0, 12);
    const keptFile = (page: number) => `${this.blobPath(rec.sha256)}.ocr-page-${page}-${keptRun}.json`;
    const kept: ExtractOptions['kept'] = {
      get: (page) => readJson<PageRead | null>(keptFile(page), null),
      put: (page, got) => atomicWrite(keptFile(page), JSON.stringify(got)),
    };
    const end = (stage: 'done' | 'failed') => {
      const job = this.ocrJobs.get(rec.id);
      if (!job) return;
      this.ocrJobs.delete(rec.id);
      tell({ ...job, stage });
    };
    const read: ReadPages = await (
      outlook
        ? this.readOutlookFile(rec, onOcr)
        : heic
          ? extractPages(this.readVerified(heic), `${rec.name}.png`, {
              ocr: this.ocr,
              parallel: this.ocrParallel,
              onOcr,
              video: this.video,
            })
          : extractPages(this.readVerified(rec), rec.name, {
              ocr: this.ocr,
              parallel: this.ocrParallel,
              onOcr,
              kept,
              video: this.video,
              passwords,
              // An archive's files are unpacked as it is read, each kept as a document of its own as it comes out.
              ...(this.isArchive(rec)
                ? {
                    archive: {
                      depth: this.archiveDepth(rec),
                      onFile: (entry: ListedEntry, data: Buffer) => {
                        this.keepArchiveEntry(rec, entry, data);
                      },
                    },
                  }
                : {}),
            }).catch((err: unknown) => {
              if (err instanceof UnsupportedDocument && err.password && passwords.length > 0)
                this.refused.set(rec.sha256, new Set([...(refused ?? []), ...passwords]));
              throw err;
            })
    ).then(
      (got) => {
        end('done');
        return got;
      },
      (err: unknown) => {
        end('failed');
        throw err;
      },
    );
    // The words are kept a page at a time beside the copy, not in the text, which is read whole for every search.
    const { words, grids, ...extracted } = read;
    atomicWrite(
      this.textCacheFile(rec),
      JSON.stringify({
        ...extracted,
        name: rec.name,
        v: TEXT_VERSION,
        ...(READER[path.extname(rec.name).toLowerCase()]
          ? { reader: READER[path.extname(rec.name).toLowerCase()] }
          : {}),
        ...(extracted.ocr && Object.keys(extracted.ocr).length > 0 ? { engine: this.ocrEngine } : {}),
      }),
    );
    for (const [page, lines] of Object.entries(words ?? {}))
      atomicWrite(this.wordsFile(rec, Number(page)), JSON.stringify(lines));
    for (const [page, tables] of Object.entries(grids ?? {}))
      atomicWrite(this.tablesFile(rec, Number(page)), JSON.stringify(tables));
    // The reading is whole and kept: the pages kept one by one while it went on are no longer needed.
    this.dropKeptPages(rec);
    this.forgetDismissed();
    // The pages of a part follow this reading; what is kept beside each part is made again from it.
    for (const part of this.partsOf(rec)) {
      const [from, to] = part.derivedFrom!.pages!;
      if (to <= extracted.pages.length) this.keepPartReading(part, rec, from, textOfPages(extracted, from, to));
    }
    this.ensureTextVersion(rec, extracted, { words, grids });
    this.noteReading(rec, extracted);
    return extracted;
  }

  /** Records on the document which reading is its latest, by the fingerprint its text version would have. */
  private noteReading(rec: EvidenceRecord, text: ExtractedText): void {
    if (!standsAlone(rec) || !text.ocr || Object.keys(text.ocr).length === 0) return;
    const sha256 = sha256Hex(this.textVersionBytes(rec, text));
    const held = this.store.db.evidence.find((e) => e.id === rec.id);
    if (!held || held.readingSha256 === sha256) return;
    held.readingSha256 = sha256;
    rec.readingSha256 = sha256;
    this.store.save();
  }

  /**
   * Keeps beside a part's own copy what the file's reading holds for the part's pages: their text, and the words and
   * tables found on them. A part's copy is always kept, and so is this, so a part still opens with its pages' reading
   * when its file's reading is not kept here. It is only the fallback: while the file's reading is at hand a part shows
   * it, and what is kept here is made again each time the file is read.
   */
  private keepPartReading(part: EvidenceRecord, parent: EvidenceRecord, from: number, text: ExtractedText): void {
    this.forgetDismissed();
    atomicWrite(
      this.textCacheFile(part),
      JSON.stringify({
        ...text,
        name: part.name,
        v: TEXT_VERSION,
        ...(text.ocr && Object.keys(text.ocr).length > 0 ? { engine: this.ocrEngine } : {}),
      }),
    );
    for (let page = 1; page <= text.pages.length; page++) {
      const words = readJson<ScanWord[][] | null>(this.wordsFile(parent, from + page - 1), null);
      if (words) atomicWrite(this.wordsFile(part, page), JSON.stringify(words));
      else fs.rmSync(this.wordsFile(part, page), { force: true });
      const tables = readJson<PageTable[]>(this.tablesFile(parent, from + page - 1), []);
      if (tables.length > 0) atomicWrite(this.tablesFile(part, page), JSON.stringify(tables));
      else fs.rmSync(this.tablesFile(part, page), { force: true });
    }
  }

  /** Where the words the recognizer found on a page are kept, beside the document's copy. */
  private wordsFile(rec: EvidenceRecord, page: number): string {
    return `${this.blobPath(rec.sha256)}.scan-words-${page}-r${TEXT_VERSION}.json`;
  }

  /** Where the tables found on a page are kept, beside the document's copy. */
  private tablesFile(rec: EvidenceRecord, page: number): string {
    return `${this.blobPath(rec.sha256)}.scan-tables-${page}-r${TEXT_VERSION}.json`;
  }

  /** The tables found on a page when the document was read, as grids; an empty list when the page has none or none were kept. */
  keptTables(rec: EvidenceRecord, page: number): PageTable[] {
    const part = this.partOf(rec);
    // A part's pages are the file's, as the file was last read; its own copy of them is for when the file is not here.
    if (part && this.cachedBase(part.parent)) return this.keptTables(part.parent, part.from + page - 1);
    const own = readJson<PageTable[] | null>(this.tablesFile(rec, page), null);
    if (part && !own) return this.keptTables(part.parent, part.from + page - 1);
    return own ?? [];
  }

  /** Forgets what dismissed tables made of pages, because the words or tables kept for a document have changed. */
  private forgetDismissed(): void {
    this.dismissedViews.clear();
    this.dismissedLayouts.clear();
  }

  /** The file a document's pages belong to, and how many pages before its first are the file's: a part's are its file's. */
  private fileAndOffset(rec: EvidenceRecord): { root: EvidenceRecord; offset: number } {
    const part = this.partOf(rec);
    return part ? { root: part.parent, offset: part.from - 1 } : { root: rec, offset: 0 };
  }

  /** The tables a person said are not tables on a page of this document, which are stored against its file's page. */
  marksOn(rec: EvidenceRecord, page: number): TableDismissal[] {
    const { root, offset } = this.fileAndOffset(rec);
    return this.store.db.tableDismissals.filter(
      (d) => d.projectId === root.projectId && d.sha256 === root.sha256 && d.page === offset + page,
    );
  }

  /** The tables people dismissed in a project. */
  dismissalsOf(projectId: string): TableDismissal[] {
    return this.store.db.tableDismissals.filter((d) => d.projectId === projectId);
  }

  /** How many tables a person dismissed on each page of this document, by page of the document. */
  dismissedPages(rec: EvidenceRecord, pages: number): Record<number, number> {
    const { root, offset } = this.fileAndOffset(rec);
    const out: Record<number, number> = {};
    for (const d of this.store.db.tableDismissals) {
      const page = d.page - offset;
      if (d.projectId === root.projectId && d.sha256 === root.sha256 && page >= 1 && page <= pages)
        out[page] = (out[page] ?? 0) + 1;
    }
    return out;
  }

  /** The file and the page of it that a page of this document is, for a decision stored against the file. */
  pageInFile(rec: EvidenceRecord, page: number): { root: EvidenceRecord; page: number } {
    const { root, offset } = this.fileAndOffset(rec);
    return { root, page: offset + page };
  }

  /**
   * What a page shows once tables a person dismissed are taken out: the tables still found, which dismissals apply,
   * and the page's text. A dismissal applies when its table is found on the page again and the page can be written
   * without it, from the words kept for the document; where either is not so (the document's kept reading was
   * thrown away with its working copy), it waits, and applies when the document is read next.
   */
  private pageView(rec: EvidenceRecord, base: ExtractedText, page: number, marks: TableDismissal[]): PageView {
    const key = `${rec.id}|${page}|${marks.map((m) => m.id).join(',')}`;
    const had = this.dismissedViews.get(key);
    if (had) return had;
    const grids = this.keptTables(rec, page);
    const found = matchTables(
      grids,
      marks.map((m) => m.box),
    );
    const none: PageView = { shown: grids, applied: [], text: null, written: [] };
    let view = none;
    const text = base.pages[page - 1];
    const layout = found.size > 0 && text !== undefined ? this.layoutOf(rec, base).at(page) : undefined;
    const built = layout
      ? bodyWithoutTables(
          layout,
          marks.map((m) => m.box),
        )
      : null;
    if (built && text.includes(built.before)) {
      const applied = [...found].map(([i, k]) => ({ mark: marks[k], grid: grids[i] }));
      // Kept with the decision, for a reading of the page without the words' places (see `linesWithout`).
      for (const { mark } of applied) mark.lines ??= { before: built.before, after: built.after };
      view = {
        shown: grids.filter((_, i) => !found.has(i)),
        applied: applied.map(({ mark }) => mark.id),
        text: text.replace(built.before, () => built.after),
        // Each table as it was written when the person dismissed it, and as it is found now if that differs.
        written: applied.flatMap(({ mark, grid }) => {
          const then = tableMarkdown({ rows: mark.rows });
          const now = tableMarkdown(grid);
          return now === then ? [then] : [then, now];
        }),
      };
    }
    if (this.dismissedViews.size > DISMISSED_VIEWS_MAX) this.dismissedViews.clear();
    this.dismissedViews.set(key, view);
    return view;
  }

  /** The layouts (what is body, header, footer or stamp) of the pages of a document's file, from the words kept for them. */
  private layoutOf(rec: EvidenceRecord, base: ExtractedText): { at(page: number): PageLayout | undefined } {
    const { root, offset } = this.fileAndOffset(rec);
    // A part's layout is its file's, where the file's words are at hand: a header is told from the pages around it.
    const rootBase = root.id !== rec.id ? this.cachedBase(root) : null;
    const [from, text] = rootBase ? ([root, rootBase] as const) : ([rec, base] as const);
    const key = `layout|${from.id}`;
    let layouts = this.dismissedLayouts.get(key);
    if (!layouts) {
      const read = Object.keys(text.ocr ?? {})
        .map(Number)
        .sort((a, b) => a - b);
      const tagged = tagPages(read.map((n) => this.keptWords(from, n) ?? []));
      layouts = new Map(read.map((n, i) => [n, tagged[i]]));
      if (this.dismissedLayouts.size > DISMISSED_LAYOUTS_MAX) this.dismissedLayouts.clear();
      this.dismissedLayouts.set(key, layouts);
    }
    const shift = rootBase ? offset : 0;
    return { at: (page) => layouts.get(page + shift) };
  }

  /**
   * A document's text with the tables a person said are not tables written as the lines they were read from. The
   * page's own words are the same ones in each line, left in the lines' order: a table is written row by row, with
   * the cells of a row that ran over more than one line together, which lines do not. The counts of tables and the
   * words of each dismissed table (`dismissed`) are given too. A text with nothing dismissed on it is returned as it is.
   */
  private withDismissals(rec: EvidenceRecord, base: ExtractedText): ExtractedText {
    if (this.store.db.tableDismissals.length === 0) return base;
    const { root, offset } = this.fileAndOffset(rec);
    const marked = this.store.db.tableDismissals
      .filter((d) => d.projectId === root.projectId && d.sha256 === root.sha256)
      .map((d) => d.page - offset)
      .filter((p) => p >= 1 && p <= base.pages.length);
    let out: ExtractedText | null = null;
    for (const page of new Set([...Object.keys(base.tables ?? {}).map(Number), ...marked])) {
      const marks = this.marksOn(rec, page);
      if (marks.length === 0) continue;
      const view = base.tables?.[page] ? this.pageView(rec, base, page, marks) : null;
      if (view && view.applied.length > 0 && view.text !== null) {
        out ??= { ...base, pages: [...base.pages], tables: { ...base.tables }, dismissed: { ...base.dismissed } };
        out.pages[page - 1] = view.text;
        if (view.shown.length > 0) out.tables![page] = view.shown.length;
        else delete out.tables![page];
        out.dismissed![page] = view.written;
        continue;
      }
      const lines = this.linesWithout(base.pages[page - 1], marks);
      if (!lines) continue;
      out ??= { ...base, pages: [...base.pages], tables: { ...base.tables }, dismissed: { ...base.dismissed } };
      out.pages[page - 1] = lines.text;
      out.dismissed![page] = lines.written;
    }
    if (out && Object.keys(out.tables ?? {}).length === 0) delete out.tables;
    return out ?? base;
  }

  /**
   * A page's text with its dismissed tables written as lines from what was kept with the dismissals, for a reading
   * that has no words' places to write them from: the latest dismissal whose page body is found in the text, with
   * those made before it. Null when none is.
   */
  private linesWithout(
    text: string | undefined,
    marks: TableDismissal[],
  ): { text: string; written: string[]; applied: string[] } | null {
    if (text === undefined) return null;
    const latest = [...marks]
      .sort((a, b) => b.at.localeCompare(a.at))
      .find((m) => m.lines && text.includes(m.lines.before));
    if (!latest?.lines) return null;
    const { before, after } = latest.lines;
    const applied = marks.filter((m) => m.at <= latest.at);
    return {
      text: text.replace(before, () => after),
      written: applied.map((m) => tableMarkdown({ rows: m.rows })),
      applied: applied.map((m) => m.id),
    };
  }

  /**
   * The tables found on a page as a person sees them: those not dismissed, and the dismissals on the page with whether
   * each applies now (see `pageView`). Reads nothing again.
   */
  tablesOn(
    rec: EvidenceRecord,
    page: number,
  ): { shown: PageTable[]; dismissed: { mark: TableDismissal; applied: boolean }[] } {
    const marks = this.marksOn(rec, page);
    const base = marks.length > 0 ? this.cachedBase(rec, true) : null;
    if (!base) return { shown: this.keptTables(rec, page), dismissed: marks.map((mark) => ({ mark, applied: false })) };
    const view = this.pageView(rec, base, page, marks);
    // Read without the words' places (from its text version): applied from what was kept with the dismissals.
    const kept = view.applied.length === 0 ? this.linesWithout(base.pages[page - 1], marks) : null;
    return {
      shown: view.shown,
      dismissed: marks.map((mark) => ({
        mark,
        applied: view.applied.includes(mark.id) || (kept?.applied.includes(mark.id) ?? false),
      })),
    };
  }

  /**
   * The words the recognizer found on a page when the document was read, line by line with their boxes as fractions
   * of the page's picture; null when none were kept (the document was read by an earlier way of reading, or the
   * kept words are gone). Nothing is read again to answer.
   */
  keptWords(rec: EvidenceRecord, page: number): ScanWord[][] | null {
    const part = this.partOf(rec);
    if (part && this.cachedBase(part.parent)) return this.keptWords(part.parent, part.from + page - 1);
    const own = readJson<ScanWord[][] | null>(this.wordsFile(rec, page), null);
    if (part && !own) return this.keptWords(part.parent, part.from + page - 1);
    return own;
  }

  /** Keeps the words of one page read again, for a document whose words were not kept. */
  keepWords(rec: EvidenceRecord, page: number, lines: ScanWord[][]): void {
    this.forgetDismissed();
    atomicWrite(this.wordsFile(rec, page), JSON.stringify(lines));
  }

  /**
   * Whether a document can be shown now without reading a whole document again to remake it: it is
   * held here, or a copy saved beside the originals checks out. Does not run OCR.
   */
  async availableQuickly(rec: EvidenceRecord): Promise<boolean> {
    if (this.hasCopy(rec)) return true;
    if (!rec.derivedFrom) return true;
    if (rec.derivedFrom.method !== 'ocr-text') return true;
    return (await this.adoptShared(rec)) === 'adopted';
  }

  /** Takes the copy saved beside the originals (made on a teammate's computer), if there is one and it matches its record. */
  private async adoptShared(rec: EvidenceRecord): Promise<'adopted' | 'missing' | 'mismatch'> {
    if (!this.fetchShared) return 'missing';
    const bytes = await this.fetchShared(rec).catch((err) => {
      console.warn(`[evidence] shared copy of ${rec.id} not fetched`, err);
      return null;
    });
    if (!bytes) return 'missing';
    if (sha256Hex(bytes) !== rec.sha256) return 'mismatch';
    this.putBytes(rec.sha256, bytes, true);
    return 'adopted';
  }

  /** The document's text if it has already been read while its copy is held, without reading it now. */
  textIfRead(rec: EvidenceRecord): ExtractedText | null {
    const part = this.partOf(rec);
    if (part) {
      const whole = this.textIfRead(part.parent);
      return whole ? textOfPages(whole, part.from, part.to) : this.cachedText(rec);
    }
    return this.cachedText(rec);
  }

  /**
   * When the text kept beside a document was last written, and its size, as one string; null when none is kept. What
   * is worked out from a document's text can be kept against it and worked out again only when this changes.
   */
  keptTextStamp(rec: EvidenceRecord): string | null {
    try {
      const st = fs.statSync(this.textCacheFile(rec));
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return null;
    }
  }

  /** The text kept beside a document when it was read, by whatever way of reading was in use then; null if none. */
  keptText(rec: EvidenceRecord): ExtractedText | null {
    const part = this.partOf(rec);
    if (part) {
      const whole = this.keptText(part.parent);
      if (whole) return textOfPages(whole, part.from, part.to);
    }
    const kept = this.cachedText(rec, true);
    return kept?.pages ? kept : null;
  }

  /**
   * Delete a transcript the app made (a formatted transcript a model wrote, or speech written out): its record goes,
   * and its bytes and what was kept beside them, unless another record is the same file. The audit log keeps what it
   * was: its name, fingerprint, size, how it was made and from what. Nothing else is deleted, and what cites it is the
   * caller's to have checked.
   */
  deleteTranscript(rec: EvidenceRecord, actor: string): void {
    const method = rec.derivedFrom?.method;
    if (method !== 'model-transcript' && method !== 'speech-transcript' && method !== 'ocr-text')
      throw new Error(`"${rec.name}" is not a transcript or text version the app made, and cannot be deleted.`);
    const db = this.store.db;
    db.evidence = db.evidence.filter((e) => e.id !== rec.id);
    // A text version is the original's reading: that reading, and the pages kept as it was made, go with it, so the
    // original is read afresh by text recognition the next time it is opened, rather than given the same words back.
    if (method === 'ocr-text') {
      const original = db.evidence.find((e) => e.id === rec.derivedFrom!.evidenceId);
      if (original) {
        if (original.readingSha256 === rec.sha256) delete original.readingSha256;
        if (this.hasCopy(original)) this.discardKeptText(original);
      }
    }
    db.dirtyDerived = db.dirtyDerived.filter((id) => id !== rec.id);
    const shas = [rec.sha256, ...(rec.positions ? [rec.positions.sha256] : [])].filter(
      (sha) => !db.evidence.some((e) => e.sha256 === sha || e.positions?.sha256 === sha),
    );
    this.store.save();
    for (const dir of [this.dir, this.tmp]) {
      let names: string[];
      try {
        names = fs.readdirSync(dir);
      } catch {
        continue;
      }
      // "<sha256>" is the copy; "<sha256>.<something>" was worked out from it.
      for (const name of names)
        if (shas.includes(name.split('.')[0])) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
    }
    this.audit.append({
      actor,
      projectId: rec.projectId,
      action: 'evidence.delete',
      detail: {
        evidenceId: rec.id,
        name: rec.name,
        sha256: rec.sha256,
        size: rec.size,
        method,
        engine: rec.derivedFrom!.engine,
        parentEvidenceId: rec.derivedFrom!.evidenceId,
        parentSha256: rec.derivedFrom!.sha256,
      },
    });
  }

  /** The project's evidence records. */
  recordsOf(projectId: string): EvidenceRecord[] {
    return this.store.db.evidence.filter((e) => e.projectId === projectId);
  }

  /**
   * Something worked out from the verified bytes that is costly to make again, such as a still
   * from a video. Kept beside the stored copy so the same picture is shown every time it is cited.
   */
  async derived(rec: EvidenceRecord, key: string, make: (bytes: Buffer) => Promise<Buffer>): Promise<Buffer> {
    await this.ensure(rec);
    const file = `${this.blobPath(rec.sha256)}.${key}`;
    // A copy already made is returned as it is: re-reading and re-hashing a whole video to hand back one still is
    // wasted. The original is still checked whenever something new is made from it, and by "Verify evidence".
    if (fs.existsSync(file)) return fs.readFileSync(file);
    const made = await make(this.readVerified(rec));
    atomicWrite(file, made);
    return made;
  }

  /**
   * Check every document against its recorded fingerprint: a kept copy is re-hashed, and a
   * document with no kept copy is fetched from its source again and compared. `unreachable` counts
   * the ones whose source could not be read from this computer.
   */
  async verifyAll(projectId: string): Promise<{ checked: number; failed: string[]; unreachable: number }> {
    const failed: string[] = [];
    let unreachable = 0;
    let checked = 0;
    for (const rec of this.store.db.evidence.filter((e) => e.projectId === projectId)) {
      try {
        await this.ensure(rec);
        this.readVerified(rec);
        checked += 1;
      } catch (err) {
        if (err instanceof IntegrityError) {
          failed.push(rec.id);
          checked += 1;
        } else unreachable += 1;
      }
    }
    return { checked, failed, unreachable };
  }
}

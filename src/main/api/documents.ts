import { compareFacts } from '../../shared/chronology';
import { errorText, lowConfidencePages, shortHash } from '../../shared/text';
import path from 'node:path';
import {
  type Api,
  type EvidenceRecord,
  type FrameGrab,
  type PageTable,
  type TableDismissal,
  HIGHLIGHT_COLORS,
  type DocumentHints,
  type ViewedDocument,
} from '../../shared/types';
import { annotationsFor, removeAnnotation, saveAnnotation } from '../annotations';
import { fileKey } from '../fileindex';
import { linksOfFile, notesByKey } from '../mentionLinks';
import { textCopiesIn, textCopyLinksOf } from '../textCopies';
import { deleteThreadReply, dropThread, editThreadReply, repliesUnder, replyToThread, resolveThread } from '../threads';
import { AUDIO_EXT, pdfPagePictures, UnsupportedDocument } from '../extract';
import { type PagePicture, wordsAsShown } from '../forensics/scanplace';
import { detectType } from '../forensics/metadata';
import { holdsDocuments, proposeParts } from '../forensics/documentParts';
import { keepDocumentPassword } from '../passwords';
import { emailMessages, EMAIL_EXT, isOutlookDataFile } from '../email/read';
import { splitThread } from '../../shared/thread';
import type { ChatView, EmailView, MailboxStretch } from '../../shared/types';
import { chatSpan, chatTitle, recognizeChat } from '../../shared/whatsapp';
import { MAILBOX_WINDOW, senderName, windowAt } from '../../shared/mailbox';
import { csv, fileNameBase, newId, now, saveChosenFile, sha256Hex } from '../util';
import { xlsxBytes } from '../xlsx';
import { clientInfo, type ApiContext } from './context';

/** Mailbox summaries kept in memory; all dropped past this, since each is made again from the stored mailbox. */
const SUMMARY_CACHE_MAX = 200;
/** Page pictures kept in memory, dropped all at once past this. */
const PICTURE_CACHE_MAX = 5000;
/** Documents whose hold is remembered, dropped all at once past this. */
const HOLDING_CACHE_MAX = 200;
/** The largest captured video frame kept: a still is far smaller, and a larger one is a mistake. */
const FRAME_GRAB_MAX_BYTES = 12 * 1024 * 1024;
/** The most marks a person can draw on one captured frame. */
const FRAME_NOTES_MAX = 60;

/** One of a page's tables, by its place in the list; throws when there is none there. */
function tableOf(tables: PageTable[], index: number): PageTable {
  const table = tables[index];
  if (!table || table.rows.length === 0) throw new Error('That page has no such table.');
  return table;
}

/** Opening documents in the viewer: scanned words, video frames, frozen copies and annotations. */
export function documentMethods(
  ctx: Pick<ApiContext, 'deps' | 'store' | 'audit' | 'evidence' | 'db' | 'runs' | 'exported'> & {
    storage: Pick<ApiContext['storage'], 'fileOfDocument' | 'search' | 'fullText' | 'meaning' | 'walkedFiles'>;
    access: Pick<ApiContext['access'], 'projectFor'>;
    transcripts: Pick<ApiContext['transcripts'], 'freeze' | 'scanLines'>;
  } & { api: Pick<Api, 'viewDocument'> },
): Pick<
  Api,
  | 'scanWords'
  | 'documentHints'
  | 'pageTables'
  | 'pageTableCsv'
  | 'exportPageTable'
  | 'dismissedTables'
  | 'dismissTable'
  | 'restoreTable'
  | 'readAgain'
  | 'deleteTranscript'
  | 'findDocumentParts'
  | 'splitDocument'
  | 'viewDocument'
  | 'documentLinks'
  | 'captureFrame'
  | 'saveFrameGrab'
  | 'removeFrameGrab'
  | 'frameImage'
  | 'freezeDocument'
  | 'openEmailAttachment'
  | 'saveAnnotation'
  | 'removeAnnotation'
  | 'replyToThread'
  | 'editThreadReply'
  | 'deleteThreadReply'
  | 'resolveThread'
  | 'keepOpen'
  | 'unlockDocument'
  | 'openDocumentWindow'
> {
  const { deps, store, audit, evidence, db, runs, exported } = ctx;
  const { projectFor } = ctx.access;
  const { fileOfDocument } = ctx.storage;
  const { freeze, scanLines } = ctx.transcripts;

  /**
   * What the bar over a long mailbox says of the whole of it (how many messages, how many of them rebuilt from what
   * another quotes, who wrote in it), worked out once from all its messages and remembered by the file's fingerprint:
   * the screen is sent one stretch of the mailbox at a time and cannot count the rest.
   */
  const summaries = new Map<string, Pick<MailboxStretch, 'messages' | 'rebuilt' | 'people' | 'peopleCount'>>();
  const mailboxSummary = (sha256: string, pages: string[]) => {
    const key = `${sha256}:${pages.length}`;
    const had = summaries.get(key);
    if (had) return had;
    let messages = 0;
    let rebuilt = 0;
    const people = new Set<string>();
    for (const page of pages)
      for (const m of splitThread([page], 'email')) {
        if (m.how === 'preface') continue;
        messages += 1;
        if (m.how !== 'file') rebuilt += 1;
        const name = senderName(m.from);
        if (name) people.add(name);
      }
    const summary = { messages, rebuilt, people: [...people].slice(0, 4), peopleCount: people.size };
    if (summaries.size >= SUMMARY_CACHE_MAX) summaries.clear();
    summaries.set(key, summary);
    return summary;
  };

  /**
   * Where a scanned PDF page's picture sits on its page, remembered by the document's fingerprint: it is asked for
   * every time the page comes into view. Null when the page has no such picture or the file cannot be read now, and
   * then the words are laid as if the picture filled the page.
   */
  const pictures = new Map<string, PagePicture | null>();
  const pictureOn = async (record: EvidenceRecord, page: number): Promise<PagePicture | null> => {
    const key = `${record.sha256}:${page}`;
    if (pictures.has(key)) return pictures.get(key)!;
    let found: PagePicture | null;
    try {
      found = (await pdfPagePictures(evidence.readVerified(record), [page])).get(page) ?? null;
    } catch {
      return null;
    }
    if (pictures.size >= PICTURE_CACHE_MAX) pictures.clear();
    pictures.set(key, found);
    return found;
  };
  /**
   * A plain-text file's sections as a WhatsApp chat export, when they are one: who wrote in it and when, and the files
   * it names that the project has. A file is had when the chat came from a ZIP archive that holds a file of that name
   * (beside the chat in the archive, or failing that anywhere in it), or when a file of that name is in the chat's
   * folder: one the project has opened, or one its folders were last listed with (the Files tab lists them). Nothing
   * is fetched to find out.
   */
  const chatViewOf = (projectId: string, record: EvidenceRecord, sections: string[]): ChatView | undefined => {
    const chat = recognizeChat(sections.join('\n'));
    if (!chat) return undefined;
    const archive = record.derivedFrom?.method === 'archive-entry' ? evidence.parentOf(record) : undefined;
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    const entries = archive ? evidence.entriesOf(archive) : [];
    const here = path.posix.dirname(record.derivedFrom?.part ?? '');
    const folder = path.posix.dirname(record.path);
    const inFolder = (p: string, name: string) =>
      same(path.posix.dirname(p), folder) && same(path.posix.basename(p), name);
    const opened = db.evidence.filter(
      (e) => e.projectId === projectId && !e.derivedFrom && e.sourceId === record.sourceId,
    );
    const listed = ctx.storage.walkedFiles.get(projectId)?.files.filter((f) => f.sourceId === record.sourceId) ?? [];
    const named = [...new Set(chat.messages.flatMap((m) => (m.attachment ? [m.attachment.name] : [])))];
    const attachments = named.flatMap((name): ChatView['attachments'] => {
      if (archive) {
        const entry =
          entries.find((e) => same(e.derivedFrom!.part ?? '', path.posix.join(here, name))) ??
          entries.find((e) => same(path.posix.basename(e.derivedFrom!.part ?? ''), name));
        return entry ? [{ name, evidenceId: entry.id }] : [];
      }
      const rec = opened.find((e) => inFolder(e.path, name));
      if (rec) return [{ name, evidenceId: rec.id }];
      const file = listed.find((f) => inFolder(f.path, name));
      return file ? [{ name, file: { sourceId: file.sourceId, fileRef: file.fileRef } }] : [];
    });
    const span = chatSpan(chat);
    return {
      title: chatTitle(chat, record.name, archive?.name),
      order: chat.order,
      orderNote: chat.orderNote,
      shape: chat.shape,
      messages: chat.messages.length,
      participants: chat.participants,
      ...(span ? { first: span.first, last: span.last } : {}),
      attachments,
    };
  };

  /** The link between a plain-text copy and its original, when this file is either (see textCopies.ts). */
  const copyLinks = (projectId: string, key: string) =>
    textCopyLinksOf(textCopiesIn(db, evidence, projectId, key), projectId, key, notesByKey(db, projectId));
  // How many documents a file looks like it holds, by the file's fingerprint: worked out once, from its kept text.
  const holding = new Map<string, number | null>();
  const holdsOf = (sha256: string, text: Parameters<typeof holdsDocuments>[0]): number | undefined => {
    if (!holding.has(sha256)) {
      if (holding.size > HOLDING_CACHE_MAX) holding.clear();
      holding.set(sha256, holdsDocuments(text) ?? null);
    }
    return holding.get(sha256) ?? undefined;
  };
  /**
   * What the text already read says about a document, for its panel: pages the recognizer was unsure of, pages with
   * tables written into their text, and how many documents a PDF looks like it holds. Nothing is read to find out, so
   * a document not read yet has none of them; `documentHints` asks again once its reading is done.
   */
  const readingHints = (record: EvidenceRecord, kind: ViewedDocument['kind'], isPart: boolean): DocumentHints => {
    // A part of a file reads from the file's own reading, so its pages carry the file's flags and tables.
    const readable = (!record.derivedFrom || isPart) && (kind === 'pdf' || kind === 'image');
    const text = readable || (kind === 'pdf' && !record.derivedFrom) ? evidence.textIfRead(record) : null;
    if (!text) return {};
    const unsure = readable ? lowConfidencePages(text.ocr) : [];
    // An original PDF already read that looks like several documents: worked out from the kept text alone (a few
    // regular expressions over the pages, about 20 ms for 250 pages, and remembered by fingerprint), never from the PDF.
    const holds = kind === 'pdf' && !record.derivedFrom ? holdsOf(record.sha256, text) : undefined;
    const marked = evidence.dismissedPages(record, text.pages.length);
    const dismissed = Object.keys(marked).length > 0 ? marked : undefined;
    return {
      ...(readable && text.ocr && Object.keys(text.ocr).length > 0 ? { ocrRead: true } : {}),
      ...(unsure.length > 0 ? { unsurePages: unsure } : {}),
      ...(readable && text.unread?.length ? { unreadPages: text.unread } : {}),
      ...(readable && text.tables ? { tablePages: text.tables } : {}),
      ...(readable && dismissed ? { dismissedTablePages: dismissed } : {}),
      ...(holds ? { holdsDocuments: holds } : {}),
    };
  };
  return {
    async documentHints(projectId, evidenceId) {
      projectFor(projectId, false);
      const record = evidence.get(evidenceId, projectId);
      // The kind is told from the bytes as viewDocument does, but only for a document whose text is at hand.
      if (!evidence.textIfRead(record)) return {};
      await evidence.ensure(record);
      const type = detectType(evidence.readVerified(record));
      const kind = type === 'pdf' ? 'pdf' : ['jpeg', 'png', 'gif', 'webp', 'bmp'].includes(type) ? 'image' : 'other';
      return readingHints(record, kind, evidence.partOf(record) !== undefined);
    },

    async scanWords(projectId, evidenceId, page) {
      projectFor(projectId, false);
      const record = evidence.get(evidenceId, projectId);
      const lines = await scanLines(record, page);
      if (!lines || !/\.pdf$/i.test(record.name)) return lines;
      // The words are kept as places in the page's picture; the screen lays them over the page as it is shown.
      const picture = await pictureOn(record, page);
      return picture ? wordsAsShown(lines, picture) : lines;
    },

    async pageTables(projectId, evidenceId, page) {
      projectFor(projectId, false);
      return evidence.tablesOn(evidence.get(evidenceId, projectId), page).shown;
    },

    async pageTableCsv(projectId, evidenceId, page, index) {
      projectFor(projectId, false);
      return csv(tableOf(evidence.tablesOn(evidence.get(evidenceId, projectId), page).shown, index).rows);
    },

    async exportPageTable(projectId, evidenceId, page, index) {
      const { member } = projectFor(projectId, false);
      const record = evidence.get(evidenceId, projectId);
      const table = tableOf(evidence.tablesOn(record, page).shown, index);
      const base = fileNameBase(`${record.name.replace(/\.[^.]*$/, '')}-p${page}-table${index + 1}`);
      const file = await deps.chooseSavePath(`${base}.xlsx`);
      if (!file) return null;
      // Each cell is written as the text it was read as: a number read from a scan is not turned into one.
      const bytes = await xlsxBytes([
        {
          name: `Page ${page} table ${index + 1}`.slice(0, 31),
          rows: table.rows,
          widths: table.rows[0].map((_, c) => Math.min(60, Math.max(8, ...table.rows.map((r) => r[c].length + 2)))),
        },
      ]);
      saveChosenFile(file, bytes);
      const sha256 = sha256Hex(bytes);
      audit.append({
        actor: member.id,
        projectId,
        action: 'document.table_export',
        detail: {
          evidenceId: record.id,
          name: record.name,
          page,
          table: index + 1,
          rows: table.rows.length,
          columns: table.rows[0].length,
          sha256,
          bytes: bytes.length,
        },
      });
      exported.add(file);
      return { file, sha256, bytes: bytes.length };
    },

    async dismissedTables(projectId, evidenceId, page) {
      projectFor(projectId, false);
      return evidence.tablesOn(evidence.get(evidenceId, projectId), page).dismissed.map(({ mark, applied }) => ({
        id: mark.id,
        rows: mark.rows.length,
        columns: mark.rows[0]?.length ?? 0,
        heading: (mark.rows[0] ?? []).filter((c) => c !== '').join(', '),
        applied,
      }));
    },

    async dismissTable(projectId, evidenceId, page, index) {
      const { member } = projectFor(projectId, true);
      const record = evidence.get(evidenceId, projectId);
      const table = tableOf(evidence.tablesOn(record, page).shown, index);
      const at = evidence.pageInFile(record, page);
      const mark: TableDismissal = {
        id: newId('tdm'),
        projectId,
        evidenceId: at.root.id,
        sha256: at.root.sha256,
        page: at.page,
        box: { x0: table.x0, y0: table.y0, x1: table.x1, y1: table.y1 },
        rows: table.rows,
        by: member.id,
        at: now(),
      };
      db.tableDismissals.push(mark);
      // It has to change the page, or it would only hide a table that is still in the text: the words it is written
      // from are kept with the reading, and a document read before they were (or whose copy was let go) says so.
      if (!evidence.tablesOn(record, page).dismissed.some((d) => d.mark.id === mark.id && d.applied)) {
        db.tableDismissals = db.tableDismissals.filter((d) => d.id !== mark.id);
        throw new Error(
          `The words this page was read from are not kept here, so its table cannot be shown as lines. Read "${record.name}" again with text recognition first.`,
        );
      }
      store.save();
      audit.append({
        actor: member.id,
        projectId,
        action: 'document.table_dismiss',
        detail: {
          evidenceId: record.id,
          name: record.name,
          page,
          dismissalId: mark.id,
          rows: table.rows.length,
          columns: table.rows[0].length,
        },
      });
      ctx.storage.search.retext(projectId, at.root);
    },

    async restoreTable(projectId, evidenceId, dismissalId) {
      const { member } = projectFor(projectId, true);
      const record = evidence.get(evidenceId, projectId);
      const { root } = evidence.pageInFile(record, 1);
      const mark = db.tableDismissals.find(
        (d) => d.projectId === projectId && d.id === dismissalId && d.sha256 === root.sha256,
      );
      if (!mark) throw new Error('That table was not dismissed on this document.');
      db.tableDismissals = db.tableDismissals.filter((d) => d.id !== mark.id);
      store.save();
      const page = mark.page - (evidence.pageInFile(record, 1).page - 1);
      audit.append({
        actor: member.id,
        projectId,
        action: 'document.table_restore',
        detail: { evidenceId: record.id, name: record.name, page, dismissalId: mark.id },
      });
      ctx.storage.search.retext(projectId, root);
    },

    async readAgain(projectId, evidenceId) {
      const { member } = projectFor(projectId, true);
      const record = evidence.open(evidenceId, projectId, {
        actor: member.id,
        via: 'read_again',
        user: { id: member.id, name: member.name },
        client: (deps.clientInfo ?? clientInfo)(),
      });
      if (!evidence.canReadAgain(record))
        throw new Error('Only a PDF, a picture or a photograph, not a copy the app made, can be read again.');
      try {
        await evidence.readAgain(record);
      } finally {
        if (runs.size === 0) evidence.releaseWorkingCopies();
      }
    },

    async deleteTranscript(projectId, evidenceId) {
      const { member } = projectFor(projectId, true);
      const record = evidence.get(evidenceId, projectId);
      const method = record.derivedFrom?.method;
      if (method !== 'model-transcript' && method !== 'speech-transcript' && method !== 'ocr-text')
        throw new Error('Only a transcript or a text version the app made can be deleted.');
      // Findings made on it go with it. Other work that rests on it (facts, people, answers, highlights) holds it until
      // that is rejected or removed.
      const cites = (c: { evidenceId: string }[]) => c.some((x) => x.evidenceId === evidenceId);
      // Rejected or withdrawn, it rests on nothing any more.
      const standing = <T extends { projectId: string; status: string; withdrawn?: unknown }>(all: T[]) =>
        all.filter((x) => x.projectId === projectId && x.status !== 'rejected' && !x.withdrawn);
      const citing: [number, string, string][] = [
        [standing(db.facts).filter((f) => cites(f.citations)).length, 'chronology fact', 'chronology facts'],
        [standing(db.people).filter((p) => cites(p.citations)).length, 'person in Who’s who', 'people in Who’s who'],
        [
          standing(db.reviewCells).filter((c) => c.evidenceId === evidenceId || cites(c.citations)).length,
          'review table answer',
          'review table answers',
        ],
        [
          db.annotations.filter((a) => a.projectId === projectId && a.evidenceId === evidenceId).length,
          'highlight',
          'highlights',
        ],
      ];
      const named = citing.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
      if (named.length > 0) {
        const list = named.length === 1 ? named[0] : `${named.slice(0, -1).join(', ')} and ${named.at(-1)}`;
        throw new Error(
          `This transcript is cited by ${list}. Reject the facts and answers, and remove the highlights, that cite it, then delete it.`,
        );
      }
      const findings = db.findings.filter(
        (f) => f.projectId === projectId && (cites(f.citations) || f.about?.evidenceId === evidenceId),
      );
      if (findings.length > 0) {
        const gone = new Set(findings.map((f) => f.id));
        db.findings = db.findings.filter((f) => !gone.has(f.id));
        store.save();
        // Each is kept whole in the log: what it said, what it quoted, who made and reviewed it.
        for (const f of findings)
          audit.append({
            actor: member.id,
            projectId,
            action: 'finding.delete',
            detail: { findingId: f.id, transcriptId: evidenceId, transcriptName: record.name, finding: f },
          });
      }
      ctx.storage.fullText.forgetDocument(projectId, evidenceId);
      // A text version's words are the original's in word search too: they go, and are read again when next needed.
      if (method === 'ocr-text') ctx.storage.fullText.forgetDocument(projectId, record.derivedFrom!.evidenceId);
      evidence.deleteTranscript(record, member.id);
      ctx.storage.meaning.kick();
    },

    async findDocumentParts(projectId, evidenceId) {
      const { member } = projectFor(projectId, false);
      const record = evidence.open(evidenceId, projectId, {
        actor: member.id,
        via: 'find_parts',
        user: { id: member.id, name: member.name },
        client: (deps.clientInfo ?? clientInfo)(),
      });
      try {
        return await proposeParts(evidence, record);
      } finally {
        if (runs.size === 0) evidence.releaseWorkingCopies();
      }
    },

    async splitDocument(projectId, evidenceId, parts) {
      const { member } = projectFor(projectId, true);
      const record = evidence.open(evidenceId, projectId, {
        actor: member.id,
        via: 'split',
        user: { id: member.id, name: member.name },
        client: (deps.clientInfo ?? clientInfo)(),
      });
      try {
        return await evidence.addParts(
          record,
          parts.map((p) => ({ ...p, proposedBy: p.proposedBy ?? 'person' })),
          member.id,
        );
      } finally {
        if (runs.size === 0) evidence.releaseWorkingCopies();
      }
    },

    async viewDocument(projectId, evidenceId, options) {
      const { member } = projectFor(projectId, false);
      // A text version that is no longer on this computer would have to be made again by reading the
      // whole scan, which takes minutes and may not come out word for word the same. Show its original,
      // where the same text lies over each page, and say why.
      const asked = db.evidence.find((e) => e.id === evidenceId && e.projectId === projectId);
      if (asked?.derivedFrom?.method === 'ocr-text' && !(await evidence.availableQuickly(asked))) {
        const original = await ctx.api.viewDocument(projectId, asked.derivedFrom.evidenceId);
        return {
          ...original,
          notice: `The text version "${asked.name}" is not kept on this computer, so its original is shown instead. Its text is read from each page as you go, and you can select and highlight it there. Text versions made from now on are kept.`,
        };
      }
      // Looking at a document is an access like any other, by a person this time.
      const record = evidence.open(evidenceId, projectId, {
        actor: member.id,
        via: 'viewer',
        user: { id: member.id, name: member.name },
        client: (deps.clientInfo ?? clientInfo)(),
      });
      await evidence.ensure(record);
      // Kept while the screen that asked for it opens it (it then says it has it open, see keepOpen).
      evidence.holdBriefly(record);
      // An Outlook data file, of any size, is never read into memory: it is shown as the text read from its copy on
      // disk, whose fingerprint is checked here as any other document's is when it is shown.
      const outlook = isOutlookDataFile(record.name);
      if (outlook) await evidence.verifiedPath(record);
      const stored = outlook ? Buffer.alloc(0) : evidence.readVerified(record);
      let bytes = stored;
      let kind: ViewedDocument['kind'] = 'other';
      let type = outlook ? 'unknown' : detectType(bytes);
      // A HEIC photograph is shown through its PNG copy; highlights and comments still go on the original.
      let shownFrom: EvidenceRecord | null = null;
      if (evidence.isHeicPhoto(record)) {
        shownFrom = await evidence.pictureCopy(record, member.id);
        bytes = evidence.readVerified(shownFrom);
        type = 'png';
      }
      if (type === 'pdf') kind = 'pdf';
      else if ((type === 'mp4' || type === 'matroska') && !/\.(m4a|mp3|wav)$/i.test(record.name)) kind = 'video';
      else if (['jpeg', 'png', 'gif', 'webp', 'bmp'].includes(type)) kind = 'image';
      let sections: string[] | undefined;
      let unit: ViewedDocument['unit'];
      // A document saved with a password to open asks for it on the document screen (see unlockDocument).
      let passwordRequired = false;
      // Why an Outlook data file could not be read (it is not one, or it is encrypted), said on its screen.
      let unreadable: string | undefined;
      if (kind === 'other') {
        const text = await evidence.text(record).catch((err: unknown) => {
          passwordRequired = err instanceof UnsupportedDocument && err.password;
          if (outlook) unreadable = errorText(err);
          return null;
        });
        if (text && text.pages.some((p) => p.trim() !== '')) {
          kind = 'text';
          sections = text.pages;
          unit = text.unit;
        }
      }
      // An email or mailbox: its messages and attachments. A PDF already read: an email thread printed in it.
      let email: EmailView | undefined;
      let mailbox: MailboxStretch | undefined;
      const ext = path.extname(record.name).toLowerCase();
      if (kind === 'text' && sections && (EMAIL_EXT.has(ext) || outlook)) {
        let messages: { attachments: Omit<EmailView['attachments'][number], 'message' | 'part'>[] }[] = [];
        try {
          messages = outlook
            ? // Listed when the file was read: no attachment's bytes are read to offer it.
              (await evidence.mailboxListing(record)).attachments.map((list) => ({
                attachments: list.map(({ message, ...a }) => ({ ...a, ...(message ? { item: true } : {}) })),
              }))
            : emailMessages(stored, ext).map((m) => ({
                attachments: m.attachments.map((a) => ({
                  name: a.name,
                  size: a.data.length,
                  contentType: a.contentType,
                  ...(a.inline ? { inline: true } : {}),
                  ...(a.message && !a.data.length ? { item: true } : {}),
                })),
              }));
        } catch {
          // Read as text already; without its parts there are no attachments to offer.
        }
        const isMailbox = ext === '.mbox' || outlook;
        // A mailbox of more messages than are shown at once is sent a stretch at a time: the stretch asked for, or
        // the first, cut to where the mailbox ends.
        const long = isMailbox && sections.length > MAILBOX_WINDOW;
        const from = long ? Math.min(windowAt((options?.messagesFrom ?? 0) + 1), windowAt(sections.length)) : 0;
        const sent = (p: number) => !long || (p >= from && p < from + MAILBOX_WINDOW);
        // Each page of a mailbox is a message, with its own headers; each is split on its own.
        const messageOf = (page: string, p: number) =>
          splitThread([page], 'email').map((m) => ({
            ...m,
            head: m.head.map((s) => ({ ...s, page: p + 1 })),
            body: m.body.map((s) => ({ ...s, page: p + 1 })),
          }));
        const thread = isMailbox
          ? sections.flatMap((page, p) => (sent(p) ? messageOf(page, p) : []))
          : splitThread(sections, 'email');
        const attachments = messages.flatMap((m, i) =>
          m.attachments.map((a, j) => {
            const part = `${i}.${j}`;
            const done = evidence.attachmentOf(record, part);
            return { message: i, part, ...a, ...(done ? { evidenceId: done.id } : {}) };
          }),
        );
        email = { thread, attachments: long ? attachments.filter((a) => sent(a.message)) : attachments };
        if (long) {
          mailbox = {
            from,
            ...mailboxSummary(record.sha256, sections),
            attachments: attachments.filter((a) => !a.inline).length,
          };
          // Every message keeps its place, so its number is its place; only the stretch's are sent with their text.
          sections = sections.map((text, p) => (sent(p) ? text : ''));
        }
      }
      // A WhatsApp chat export: its sections are read as messages on the screen.
      const chat =
        kind === 'text' && sections && unit === 'section' && ext === '.txt'
          ? chatViewOf(projectId, record, sections)
          : undefined;
      if (kind === 'pdf') {
        const text = evidence.textIfRead(record);
        const thread = text && text.unit === 'page' ? splitThread(text.pages, 'pdf') : [];
        if (thread.filter((m) => m.how !== 'preface').length >= 2)
          email = { thread, attachments: [], pages: text!.pages };
      }
      const key = ((file) => fileKey(file.sourceId, file.fileRef))(fileOfDocument(projectId, record.id));
      const grabs = db.frameGrabs
        .filter((g) => g.projectId === projectId && (g.evidenceId === record.id || g.frameEvidenceId === record.id))
        .sort((a, b) => a.atSeconds - b.atSeconds)
        // The picture is a document of its own; its fingerprint is shown on the frame's card.
        .map((g) => ({ ...g, frameSha256: db.evidence.find((e) => e.id === g.frameEvidenceId)?.sha256 }));
      const annotations = annotationsFor(store, projectId, record.id);
      // A part of a file reads from the file's own reading, so its pages carry the file's flags and tables.
      const part = evidence.partOf(record);
      const hints = readingHints(record, kind, part !== undefined);
      const out: ViewedDocument = {
        record,
        kind,
        ...(kind === 'pdf' ? { pdf: bytes.toString('base64') } : {}),
        ...(sections ? { sections, unit } : {}),
        ...hints,
        ...(part
          ? { partOf: { evidenceId: part.parent.id, name: part.parent.name, from: part.from, to: part.to } }
          : {}),
        ...(email ? { email } : {}),
        ...(mailbox ? { mailbox } : {}),
        ...(chat ? { chat } : {}),
        ...(passwordRequired ? { passwordRequired: true } : {}),
        ...(unreadable ? { notice: unreadable } : {}),
        // A sound recording is played the same way, though it has nothing to show.
        ...((kind === 'video' || (kind === 'other' && AUDIO_EXT.has(path.extname(record.name).toLowerCase()))) &&
        deps.media
          ? { media: deps.media(evidence.fileOf(record, stored), record.name) }
          : {}),
        ...(kind === 'image' ? { image: `data:image/${type};base64,${bytes.toString('base64')}` } : {}),
        ...(shownFrom
          ? {
              notice: `Shown from "${shownFrom.name}", a PNG copy of this HEIC photograph made by the app (SHA-256 ${shortHash(shownFrom.sha256)}). "${record.name}" remains the original.`,
            }
          : {}),
        // A video shows the frames captured from it; a captured frame's own page shows what was written on it.
        grabs,
        replies: repliesUnder(store, projectId, [
          ...annotations.map((a) => ({ kind: 'annotation' as const, id: a.id })),
          ...grabs.map((g) => ({ kind: 'frame' as const, id: g.id })),
        ]),
        ...(evidence.frozenOf(record) ? { frozenId: evidence.frozenOf(record)!.id } : {}),
        ...(evidence.textVersionOf(record) ? { textVersionId: evidence.textVersionOf(record)!.id } : {}),
        ...(evidence.speechTranscriptOf(record) ? { speechId: evidence.speechTranscriptOf(record)!.id } : {}),
        annotations,
        citations: db.findings
          .filter((f) => f.projectId === projectId)
          .flatMap((f) =>
            f.citations
              .filter((c) => c.evidenceId === record.id)
              .map((c) => ({
                findingId: f.id,
                title: f.title,
                status: f.status,
                page: c.page,
                quote: c.quote,
                ...(c.cells ? { cells: c.cells } : {}),
              })),
          ),
        about: db.findings
          .filter((f) => f.projectId === projectId && f.about?.evidenceId === record.id)
          .map((f) => ({ findingId: f.id, title: f.title, status: f.status })),
        facts: db.facts
          .filter((f) => f.projectId === projectId && f.status !== 'rejected')
          .sort(compareFacts)
          .flatMap((f) =>
            f.citations
              .filter((c) => c.evidenceId === record.id)
              .map((c) => ({
                factId: f.id,
                date: f.date,
                ...(f.until ? { until: f.until } : {}),
                ...(f.approximate ? { approximate: true } : {}),
                statement: f.statement,
                status: f.status,
                page: c.page,
                quote: c.quote,
              })),
          ),
        note: db.fileNotes.find((n) => n.projectId === projectId && n.key === key) ?? null,
        fileKey: key,
        links: [...linksOfFile(db, projectId, key), ...copyLinks(projectId, key)],
      };
      // A video is read by the player as it plays, so its copy is not released here; it goes with the next one.
      if (runs.size === 0 && !out.media) evidence.releaseWorkingCopies();
      return out;
    },

    async documentLinks(projectId, evidenceId) {
      projectFor(projectId, false);
      const file = fileOfDocument(projectId, evidenceId);
      const key = fileKey(file.sourceId, file.fileRef);
      return [...linksOfFile(db, projectId, key), ...copyLinks(projectId, key)];
    },

    async unlockDocument(projectId, evidenceId, password) {
      // Opening a document with its password is an access like any other. The password is checked against the
      // document before it is kept, and it is never written to the audit log: only that the document was opened.
      const { member } = projectFor(projectId, false);
      const record = evidence.open(evidenceId, projectId, {
        actor: member.id,
        via: 'unlock',
        user: { id: member.id, name: member.name },
        client: (deps.clientInfo ?? clientInfo)(),
      });
      if (!(await evidence.opensWith(record, password)))
        throw new Error('That password does not open this document. Check it and try again.');
      keepDocumentPassword(deps.secrets, projectId, password);
      audit.append({
        actor: member.id,
        projectId,
        action: 'evidence.unlock',
        detail: { evidenceId, name: record.name, sha256: record.sha256 },
      });
    },
    async captureFrame(projectId, input) {
      const { member } = projectFor(projectId, true);
      const video = evidence.open(input.evidenceId, projectId, {
        actor: member.id,
        via: 'viewer',
        user: { id: member.id, name: member.name },
      });
      if (!(input.atSeconds >= 0) || !Number.isFinite(input.atSeconds))
        throw new Error('That is not a moment in the video.');
      const bytes = Buffer.from(input.jpeg, 'base64');
      if (detectType(bytes) !== 'jpeg') throw new Error('The captured frame is not a picture the app can keep.');
      if (bytes.length > FRAME_GRAB_MAX_BYTES) throw new Error('The captured frame is too large to keep.');
      const frame = evidence.addFrame(video, bytes, input.atSeconds, member.id);
      const existing = db.frameGrabs.find((g) => g.projectId === projectId && g.frameEvidenceId === frame.id);
      if (existing) return existing;
      const grab: FrameGrab = {
        id: newId('grab'),
        projectId,
        evidenceId: video.id,
        sha256: video.sha256,
        frameEvidenceId: frame.id,
        atSeconds: frame.derivedFrom!.atSeconds!,
        comment: '',
        notes: [],
        by: member.id,
        at: now(),
      };
      db.frameGrabs.push(grab);
      store.save();
      audit.append({
        actor: member.id,
        projectId,
        action: 'frame.capture',
        detail: {
          grabId: grab.id,
          evidenceId: video.id,
          name: video.name,
          sha256: video.sha256,
          atSeconds: grab.atSeconds,
          frameEvidenceId: frame.id,
          frameSha256: frame.sha256,
        },
      });
      return grab;
    },

    async saveFrameGrab(projectId, input) {
      const { member } = projectFor(projectId, true);
      const grab = db.frameGrabs.find((g) => g.id === input.id && g.projectId === projectId);
      if (!grab) throw new Error('That captured frame no longer exists.');
      if (input.comment !== undefined) grab.comment = input.comment.trim().slice(0, 8000);
      if (input.notes !== undefined) {
        grab.notes = input.notes.slice(0, FRAME_NOTES_MAX).map((n) => ({
          id: n.id || newId('fn'),
          text: String(n.text ?? '')
            .trim()
            .slice(0, 2000),
          x: Math.min(1, Math.max(0, Number(n.x) || 0)),
          y: Math.min(1, Math.max(0, Number(n.y) || 0)),
          ...(n.color && HIGHLIGHT_COLORS.includes(n.color) ? { color: n.color } : {}),
        }));
      }
      grab.updatedAt = now();
      store.save();
      audit.append({
        actor: member.id,
        projectId,
        action: 'frame.note',
        detail: {
          grabId: grab.id,
          evidenceId: grab.evidenceId,
          atSeconds: grab.atSeconds,
          comment: grab.comment,
          notes: grab.notes,
        },
      });
      return grab;
    },

    async removeFrameGrab(projectId, grabId) {
      const { member } = projectFor(projectId, true);
      const gone = db.frameGrabs.find((g) => g.id === grabId && g.projectId === projectId);
      if (!gone) return;
      db.frameGrabs = db.frameGrabs.filter((g) => g.id !== grabId);
      const replies = dropThread(store, projectId, { kind: 'frame', id: grabId });
      store.save();
      // What was written stays in the log, and the picture stays on record as a document.
      audit.append({
        actor: member.id,
        projectId,
        action: 'frame.remove',
        detail: {
          grabId,
          evidenceId: gone.evidenceId,
          atSeconds: gone.atSeconds,
          frameEvidenceId: gone.frameEvidenceId,
          comment: gone.comment,
          notes: gone.notes,
          ...(replies ? { replies } : {}),
          madeBy: gone.by,
        },
      });
    },

    async frameImage(projectId, grabId) {
      projectFor(projectId, false);
      const grab = db.frameGrabs.find((g) => g.id === grabId && g.projectId === projectId);
      if (!grab) throw new Error('That captured frame no longer exists.');
      const frame = evidence.get(grab.frameEvidenceId, projectId);
      await evidence.ensure(frame);
      return `data:image/jpeg;base64,${evidence.readVerified(frame).toString('base64')}`;
    },

    async freezeDocument(projectId, evidenceId) {
      const { member } = projectFor(projectId, true);
      const record = evidence.open(evidenceId, projectId, {
        actor: member.id,
        via: 'freeze',
        user: { id: member.id, name: member.name },
      });
      const frozen = await freeze(record, member.id);
      if (runs.size === 0) evidence.releaseWorkingCopies();
      return frozen.id;
    },

    async openEmailAttachment(projectId, evidenceId, part) {
      const { member } = projectFor(projectId, false);
      const record = evidence.open(evidenceId, projectId, {
        actor: member.id,
        via: 'attachment',
        user: { id: member.id, name: member.name },
      });
      const attachment = await evidence.emailAttachment(record, part, member.id);
      if (runs.size === 0) evidence.releaseWorkingCopies();
      return attachment.id;
    },

    async saveAnnotation(projectId, input) {
      const { project, member } = projectFor(projectId, true);
      const saved = await saveAnnotation({ store, audit, evidence, scanLines }, project, input, {
        actor: member.id,
        via: 'annotate',
        user: { id: member.id, name: member.name },
      });
      if (runs.size === 0) evidence.releaseWorkingCopies();
      return saved;
    },

    async removeAnnotation(projectId, annotationId) {
      const { project, member } = projectFor(projectId, true);
      removeAnnotation({ store, audit }, project, annotationId, member.id);
    },

    async replyToThread(projectId, target, body) {
      const { project, member } = projectFor(projectId, true);
      return replyToThread({ store, audit }, project, target, body, member.id);
    },

    async editThreadReply(projectId, replyId, body) {
      const { project, member } = projectFor(projectId, true);
      return editThreadReply({ store, audit }, project, replyId, body, member.id);
    },

    async deleteThreadReply(projectId, replyId) {
      const { project, member } = projectFor(projectId, true);
      deleteThreadReply({ store, audit }, project, replyId, member.id);
    },

    async resolveThread(projectId, target, resolved) {
      const { project, member } = projectFor(projectId, true);
      resolveThread({ store, audit }, project, target, resolved, member.id);
    },

    async keepOpen(projectId, evidenceId, open) {
      projectFor(projectId, false);
      const record = db.evidence.find((e) => e.id === evidenceId && e.projectId === projectId);
      if (!record) return;
      evidence.hold(record, open);
      if (!open && runs.size === 0) evidence.releaseWorkingCopies();
    },

    async openDocumentWindow(projectId, evidenceId, page) {
      projectFor(projectId, false);
      if (!deps.openWindow) throw new Error('Opening a document in a new window is not available here.');
      deps.openWindow({ project: projectId, evidence: evidenceId, ...(page ? { page: String(page) } : {}) });
    },
  };
}

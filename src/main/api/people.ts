import type { Api, EvidenceRecord, Person } from '../../shared/types';
import { nameClash, personDetail, personFields } from '../people';
import { checkTypedQuotes } from '../quoteCheck';
import { changedFields, newId, now, stampReview } from '../util';
import type { ApiContext } from './context';
import path from 'node:path';
import { communications, type MailSource, sourceMessages, type SourceMessage } from '../communications';
import { EMAIL_EXT, isOutlookDataFile } from '../email/read';
import { releaseIfIdle } from './idle';

/** Who's who: the people and organizations in a project's documents, written by reviewers or proposed by the assistant. */
export function peopleMethods(
  ctx: Pick<ApiContext, 'store' | 'audit' | 'evidence' | 'db' | 'runs'> & {
    team: Pick<ApiContext['team'], 'freshen'>;
    access: Pick<ApiContext['access'], 'projectFor'>;
    storage: Pick<ApiContext['storage'], 'fullText'>;
  },
): Pick<Api, 'listPeople' | 'addPerson' | 'setPersonStatus' | 'editPerson' | 'listCommunications'> {
  const { store, audit, evidence, db, runs } = ctx;
  const { freshen } = ctx.team;
  const { projectFor } = ctx.access;

  /**
   * The messages found in each document, kept for as long as its text is the same (told by a stamp of that text), so
   * listing who wrote to whom after a match, an undo or a new entry does not read and split every mailbox again.
   * Kept in memory only; a document whose text changes, or is read again, is worked out again.
   */
  const parsedMail = new Map<string, { stamp: string; messages: SourceMessage[] }>();
  const messagesOf = (src: MailSource, stamp: string): SourceMessage[] => {
    const had = parsedMail.get(src.evidenceId);
    if (had?.stamp === stamp) return had.messages;
    const messages = sourceMessages(src);
    if (parsedMail.size >= 2000) parsedMail.clear();
    parsedMail.set(src.evidenceId, { stamp, messages });
    return messages;
  };
  /**
   * What kind of messages a document may hold, from its name and how its text is read; null for none. A WhatsApp chat
   * export is not known by its name, so every plain-text file is a "chat" here, and gives messages only if its text is
   * one: that is worked out once for each text, with its messages (`messagesOf`), and an ordinary text file then costs
   * nothing more.
   */
  const kindOf = (rec: { name: string }, unit: string): MailSource['kind'] | null => {
    const ext = path.extname(rec.name).toLowerCase();
    return ext === '.mbox' || isOutlookDataFile(rec.name)
      ? 'mailbox'
      : EMAIL_EXT.has(ext)
        ? 'email'
        : unit === 'page' && ext === '.pdf'
          ? 'pdf'
          : unit === 'section' && ext === '.txt'
            ? 'chat'
            : null;
  };
  /** The archive a file was unpacked from, by name, which may say who a chat in it is with. */
  const containerOf = (rec: EvidenceRecord) =>
    rec.derivedFrom?.method === 'archive-entry' ? evidence.parentOf(rec)?.name : undefined;

  const personById = (personId: string): Person => {
    const person = db.people.find((p) => p.id === personId);
    if (!person) throw new Error('That entry is no longer in who’s who.');
    return person;
  };

  return {
    async listCommunications(projectId) {
      const { project } = projectFor(projectId, false);
      await freshen();
      // Every email, mailbox, attachment and file unpacked from an archive whose text is read, every PDF (a printed thread is found in its text), and
      // every plain-text file (a WhatsApp chat export is found in its text).
      const read = [
        ...evidence.textsOnRecord(projectId, new Set(project.sources.map((s) => s.id))),
        ...db.evidence
          .filter(
            (e) =>
              e.projectId === projectId &&
              (e.derivedFrom?.method === 'email-attachment' || e.derivedFrom?.method === 'archive-entry'),
          )
          .flatMap((rec) => {
            const text = evidence.textIfRead(rec);
            return text ? [{ rec, text }] : [];
          }),
      ];
      const sources: MailSource[] = read.flatMap(({ rec, text }) => {
        const kind = kindOf(rec, text.unit);
        if (!kind) return [];
        const container = containerOf(rec);
        const src: MailSource = {
          evidenceId: rec.id,
          name: rec.name,
          unit: text.unit,
          pages: text.pages,
          kind,
          ...(container ? { container } : {}),
        };
        // The text is at hand; its length to the character tells whether it is the text the messages were read from.
        const stamp = `text:${text.unit}:${text.pages.length}:${text.pages.reduce((n, p) => n + p.length, 0)}`;
        return [{ ...src, messages: messagesOf(src, stamp) }];
      });
      // A document's text is kept beside its copy, and goes when a working copy is let go (a few seconds after its
      // last screen closes, unless sealed copies are kept). The pages kept for word search stay, so a mailbox read
      // once is still counted after that, and the next time the app starts: nothing is read again for it. Its pages
      // are fetched from the index only when its messages are not already worked out from that same indexing.
      const fullText = ctx.storage.fullText;
      const have = new Set(read.map((r) => r.rec.id));
      for (const kept of fullText.searchable(projectId)) {
        if (have.has(kept.evidenceId)) continue;
        const rec = db.evidence.find((e) => e.id === kept.evidenceId && e.projectId === projectId);
        const unit = rec ? fullText.file(projectId, kept.fileKey)?.unit : undefined;
        const kind = rec && unit ? kindOf(rec, unit) : null;
        if (!rec || !unit || !kind) continue;
        have.add(rec.id);
        const stamp = `index:${kept.indexedAt}`;
        const container = containerOf(rec);
        const src: MailSource = {
          evidenceId: rec.id,
          name: rec.name,
          unit,
          pages: [],
          kind,
          ...(container ? { container } : {}),
        };
        const had = parsedMail.get(rec.id);
        if (had?.stamp === stamp) {
          sources.push({ ...src, messages: had.messages });
          continue;
        }
        const pages = fullText.filePages(projectId, kept.fileKey)?.pages;
        if (!pages?.length) continue;
        sources.push({ ...src, messages: messagesOf({ ...src, pages }, stamp) });
      }
      return communications(
        sources,
        db.people.filter((p) => p.projectId === projectId && p.status !== 'rejected'),
      );
    },

    async listPeople(projectId) {
      projectFor(projectId, false);
      // Teammates' entries arrive through the shared log; fetch what is new before listing.
      await freshen();
      return db.people
        .filter((p) => p.projectId === projectId)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    },

    async addPerson(projectId, input) {
      const { project, member } = projectFor(projectId, true);
      const fields = personFields(input);
      const clash = nameClash(db.people, projectId, fields);
      if (clash) throw new Error(`Not saved. ${clash} Add the name to that entry instead.`);
      // A reviewer's quote is held to the same check as the assistant's: word for word on the page named.
      const { citations, problems } = await checkTypedQuotes(
        evidence,
        project.id,
        member,
        'add_person',
        input.citations,
      );
      releaseIfIdle(runs, evidence);
      if (problems.length > 0) throw new Error(`Not saved. ${problems.join(' ')}`);
      const at = now();
      const person: Person = {
        id: newId('per'),
        projectId,
        chatId: '',
        ...fields,
        citations,
        status: 'confirmed',
        createdAt: at,
        proposedBy: member.name,
        author: member.id,
        reviewedBy: member.id,
        reviewedAt: at,
      };
      db.people.push(person);
      store.save();
      audit.append({
        actor: member.id,
        projectId,
        action: 'person.record',
        detail: { ...personDetail(person), by: 'person' },
      });
      return person;
    },

    async setPersonStatus(personId, status) {
      const person = personById(personId);
      const { member } = projectFor(person.projectId, true);
      // Bringing back a rejected entry must not give two entries the same name.
      if (person.status === 'rejected' && status !== 'rejected') {
        const clash = nameClash(db.people, person.projectId, person, person.id);
        if (clash) throw new Error(`Not changed. ${clash} Reject or change that entry first.`);
      }
      stampReview(person, status, member.id);
      store.save();
      audit.append({
        actor: member.id,
        projectId: person.projectId,
        action: 'person.review',
        detail: { personId, status },
      });
    },

    async editPerson(personId, patch) {
      const person = personById(personId);
      const { member } = projectFor(person.projectId, true);
      const next = personFields({ ...person, ...patch });
      if (person.status !== 'rejected') {
        const clash = nameClash(db.people, person.projectId, next, person.id);
        if (clash) throw new Error(`Not saved. ${clash}`);
      }
      const changed = changedFields(person, next, ['name', 'kind', 'role', 'aliases', 'note']);
      if (Object.keys(changed).length === 0) return person;
      delete person.role;
      delete person.note;
      Object.assign(person, next);
      const at = now();
      person.edited = { by: member.id, at };
      // As for a fact: an entry of your own stays confirmed in your name; anyone else's goes back to proposed. A
      // note alone is a reviewer's own remark and changes nothing the documents are said to show.
      const onlyNote = Object.keys(changed).every((k) => k === 'note');
      if (person.author === member.id) stampReview(person, 'confirmed', member.id, at);
      else if (!onlyNote && person.status !== 'rejected') stampReview(person, 'proposed', member.id, at);
      store.save();
      audit.append({
        actor: member.id,
        projectId: person.projectId,
        action: 'person.edit',
        detail: { personId, changed, status: person.status },
      });
      return person;
    },
  };
}

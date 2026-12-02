import type { Api, Citation, Person } from '../../shared/types';
import { nameClash, personDetail, personFields } from '../people';
import { checkQuote } from '../quoteCheck';
import { newId, now } from '../util';
import type { ApiContext } from './context';

/** Who's who: the people and organizations in a project's documents, written by reviewers or proposed by the assistant. */
export function peopleMethods(
  ctx: Pick<ApiContext, 'store' | 'audit' | 'evidence' | 'db' | 'runs'> & {
    team: Pick<ApiContext['team'], 'freshen'>;
    access: Pick<ApiContext['access'], 'projectFor'>;
  },
): Pick<Api, 'listPeople' | 'addPerson' | 'setPersonStatus' | 'editPerson'> {
  const { store, audit, evidence, db, runs } = ctx;
  const { freshen } = ctx.team;
  const { projectFor } = ctx.access;

  const personById = (personId: string): Person => {
    const person = db.people.find((p) => p.id === personId);
    if (!person) throw new Error('That entry is no longer in who’s who.');
    return person;
  };

  return {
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
      const citations: Citation[] = [];
      const problems: string[] = [];
      for (const c of input.citations) {
        const quote = c.quote.trim();
        try {
          if (quote.length < 8) throw new Error('A quote needs at least 8 characters.');
          const rec = evidence.open(c.evidenceId, project.id, {
            actor: member.id,
            via: 'add_person',
            user: { id: member.id, name: member.name },
          });
          const checked = await checkQuote(evidence, rec, c.page, quote);
          if ('problem' in checked) problems.push(checked.problem);
          else citations.push(checked.citation);
        } catch (err) {
          problems.push((err as Error).message);
        }
      }
      if (runs.size === 0) evidence.releaseWorkingCopies();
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
      person.status = status;
      person.reviewedBy = status === 'proposed' ? null : member.id;
      person.reviewedAt = status === 'proposed' ? null : now();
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
      const before = person as unknown as Record<string, unknown>;
      const after = next as Record<string, unknown>;
      const changed: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of ['name', 'kind', 'role', 'aliases', 'note'] as const) {
        if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
          changed[key] = { from: before[key] ?? null, to: after[key] ?? null };
      }
      if (Object.keys(changed).length === 0) return person;
      delete person.role;
      delete person.note;
      Object.assign(person, next);
      const at = now();
      person.edited = { by: member.id, at };
      // As for a fact: an entry of your own stays confirmed in your name; anyone else's goes back to proposed. A
      // note alone is a reviewer's own remark and changes nothing the documents are said to show.
      const onlyNote = Object.keys(changed).every((k) => k === 'note');
      if (person.author === member.id)
        Object.assign(person, { status: 'confirmed', reviewedBy: member.id, reviewedAt: at });
      else if (!onlyNote && person.status !== 'rejected')
        Object.assign(person, { status: 'proposed', reviewedBy: null, reviewedAt: null });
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

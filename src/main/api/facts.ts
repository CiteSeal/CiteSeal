import { compareFacts } from '../../shared/chronology';
import type { Api, Fact } from '../../shared/types';
import { factDetail, factFields } from '../facts';
import { checkTypedQuotes } from '../quoteCheck';
import { changedFields, newId, now, stampReview } from '../util';
import type { ApiContext } from './context';
import { missingDocuments } from '../missingDocuments';
import { releaseIfIdle } from './idle';

/** The chronology: dated facts with checked quotations, written by people or proposed by the assistant. */
export function factMethods(
  ctx: Pick<ApiContext, 'store' | 'audit' | 'evidence' | 'db' | 'runs'> & {
    team: Pick<ApiContext['team'], 'freshen'>;
    access: Pick<ApiContext['access'], 'projectFor'>;
  } & { api: Pick<Api, 'listFileIndex'> },
): Pick<Api, 'listFacts' | 'addFact' | 'setFactStatus' | 'setFactsStatus' | 'editFact' | 'listMissingDocuments'> {
  const { store, audit, evidence, db, runs } = ctx;
  const { freshen } = ctx.team;
  const { projectFor } = ctx.access;

  const factById = (factId: string): Fact => {
    const fact = db.facts.find((f) => f.id === factId);
    if (!fact) throw new Error('That fact is no longer in the chronology.');
    return fact;
  };

  return {
    async listMissingDocuments(projectId) {
      const { project } = projectFor(projectId, false);
      // Every file in the project's folders, opened or not, and every copy the app made, by name.
      const index = await ctx.api.listFileIndex(projectId);
      const known = [
        ...index.files.map((f) => f.name),
        ...index.others.map((f) => f.name),
        ...index.derived.map((d) => d.record.name),
        ...db.evidence.filter((e) => e.projectId === projectId).map((e) => e.name),
      ];
      // An email's attachments are named in its "Attachments:" line: they are in the project, inside the email.
      const read = [
        ...evidence.textsOnRecord(projectId, new Set(project.sources.map((s) => s.id))),
        ...db.evidence
          .filter((e) => e.projectId === projectId && e.derivedFrom?.method === 'email-attachment')
          .flatMap((rec) => {
            const text = evidence.textIfRead(rec);
            return text ? [{ rec, text }] : [];
          }),
      ];
      for (const { text } of read)
        for (const page of text.pages)
          for (const m of page.matchAll(/^Attachments: (.+)$/gm))
            for (const a of m[1].split('; ')) known.push(a.replace(/ \([^)]*\)$/, ''));
      return missingDocuments(
        read.map(({ rec, text }) => ({ evidenceId: rec.id, name: rec.name, unit: text.unit, pages: text.pages })),
        known,
      );
    },

    async listFacts(projectId) {
      projectFor(projectId, false);
      // Teammates' facts arrive through the shared log; fetch what is new before listing.
      await freshen();
      return db.facts.filter((f) => f.projectId === projectId).sort(compareFacts);
    },

    async addFact(projectId, input) {
      const { project, member } = projectFor(projectId, true);
      const fields = factFields(input);
      // A person's quote is held to the same check as the assistant's: word for word on the page named.
      const { citations, problems } = await checkTypedQuotes(
        evidence,
        project.id,
        member,
        'add_to_chronology',
        input.citations,
      );
      releaseIfIdle(runs, evidence);
      if (problems.length > 0) throw new Error(`Not saved. ${problems.join(' ')}`);
      // Writing it is putting your name to it, so it starts confirmed by its author, as a finding does.
      const at = now();
      const fact: Fact = {
        id: newId('fct'),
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
      db.facts.push(fact);
      store.save();
      audit.append({
        actor: member.id,
        projectId,
        action: 'fact.record',
        detail: { ...factDetail(fact), by: 'person' },
      });
      return fact;
    },

    async setFactStatus(factId, status) {
      const fact = factById(factId);
      const { member } = projectFor(fact.projectId, true);
      stampReview(fact, status, member.id);
      store.save();
      audit.append({ actor: member.id, projectId: fact.projectId, action: 'fact.review', detail: { factId, status } });
    },

    async setFactsStatus(projectId, factIds, status) {
      const { member } = projectFor(projectId, true);
      const wanted = new Set(factIds);
      const changing = db.facts.filter((f) => f.projectId === projectId && wanted.has(f.id) && f.status !== status);
      if (changing.length === 0) return 0;
      const at = now();
      for (const fact of changing) stampReview(fact, status, member.id, at);
      store.save();
      // One entry each, so the log names every fact decided and each reaches teammates with its new status.
      for (const fact of changing)
        audit.append({
          actor: member.id,
          projectId,
          action: 'fact.review',
          detail: { factId: fact.id, status, together: changing.length },
        });
      return changing.length;
    },

    async editFact(factId, patch) {
      const fact = factById(factId);
      const { member } = projectFor(fact.projectId, true);
      const next = factFields({ ...fact, ...patch });
      const changed = changedFields(fact, next, ['date', 'until', 'approximate', 'statement', 'people', 'issues']);
      if (Object.keys(changed).length === 0) return fact;
      delete fact.until;
      delete fact.approximate;
      Object.assign(fact, next);
      const at = now();
      fact.edited = { by: member.id, at };
      // Whoever confirmed it confirmed what it said before. A fact of your own stays confirmed in your name;
      // anyone else's goes back to proposed, for someone to confirm as it now reads.
      stampReview(fact, fact.author === member.id ? 'confirmed' : 'proposed', member.id, at);
      store.save();
      audit.append({
        actor: member.id,
        projectId: fact.projectId,
        action: 'fact.edit',
        detail: { factId, changed, status: fact.status },
      });
      return fact;
    },
  };
}

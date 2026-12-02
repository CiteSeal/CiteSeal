import { compareFacts } from '../../shared/chronology';
import type { Api, Citation, Fact } from '../../shared/types';
import { factDetail, factFields } from '../facts';
import { checkQuote } from '../quoteCheck';
import { newId, now } from '../util';
import type { ApiContext } from './context';

/** The chronology: dated facts with checked quotations, written by people or proposed by the assistant. */
export function factMethods(
  ctx: Pick<ApiContext, 'store' | 'audit' | 'evidence' | 'db' | 'runs'> & {
    team: Pick<ApiContext['team'], 'freshen'>;
    access: Pick<ApiContext['access'], 'projectFor'>;
  },
): Pick<Api, 'listFacts' | 'addFact' | 'setFactStatus' | 'setFactsStatus' | 'editFact'> {
  const { store, audit, evidence, db, runs } = ctx;
  const { freshen } = ctx.team;
  const { projectFor } = ctx.access;

  const factById = (factId: string): Fact => {
    const fact = db.facts.find((f) => f.id === factId);
    if (!fact) throw new Error('That fact is no longer in the chronology.');
    return fact;
  };

  return {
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
      const citations: Citation[] = [];
      const problems: string[] = [];
      for (const c of input.citations) {
        const quote = c.quote.trim();
        try {
          if (quote.length < 8) throw new Error('A quote needs at least 8 characters.');
          const rec = evidence.open(c.evidenceId, project.id, {
            actor: member.id,
            via: 'add_to_chronology',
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
      fact.status = status;
      fact.reviewedBy = status === 'proposed' ? null : member.id;
      fact.reviewedAt = status === 'proposed' ? null : now();
      store.save();
      audit.append({ actor: member.id, projectId: fact.projectId, action: 'fact.review', detail: { factId, status } });
    },

    async setFactsStatus(projectId, factIds, status) {
      const { member } = projectFor(projectId, true);
      const wanted = new Set(factIds);
      const changing = db.facts.filter((f) => f.projectId === projectId && wanted.has(f.id) && f.status !== status);
      if (changing.length === 0) return 0;
      const at = now();
      for (const fact of changing) {
        fact.status = status;
        fact.reviewedBy = status === 'proposed' ? null : member.id;
        fact.reviewedAt = status === 'proposed' ? null : at;
      }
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
      const before = fact as unknown as Record<string, unknown>;
      const after = next as Record<string, unknown>;
      const changed: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of ['date', 'until', 'approximate', 'statement', 'people', 'issues'] as const) {
        if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
          changed[key] = { from: before[key] ?? null, to: after[key] ?? null };
      }
      if (Object.keys(changed).length === 0) return fact;
      delete fact.until;
      delete fact.approximate;
      Object.assign(fact, next);
      const at = now();
      fact.edited = { by: member.id, at };
      // Whoever confirmed it confirmed what it said before. A fact of your own stays confirmed in your name;
      // anyone else's goes back to proposed, for someone to confirm as it now reads.
      if (fact.author === member.id)
        Object.assign(fact, { status: 'confirmed', reviewedBy: member.id, reviewedAt: at });
      else Object.assign(fact, { status: 'proposed', reviewedBy: null, reviewedAt: null });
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

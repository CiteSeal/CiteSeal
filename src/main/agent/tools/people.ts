import { z } from 'zod';
import { appearances, nameKey, namesOf, unlistedNames } from '../../../shared/people';
import { clip } from '../../../shared/text';
import type { Citation, Person } from '../../../shared/types';
import { nameClash, namesNotQuoted, personDetail, personFields } from '../../people';
import { checkCitations } from '../../quoteCheck';
import { changedFields, newId, now } from '../../util';
import { type AgentTool, citationsSchema, defineTool, pageOf, type ToolKit, whoOf } from './define';
import { reasonSchema, refuseUnlessOwnProposal } from './ownProposals';

const citeKey = (c: Pick<Citation, 'evidenceId' | 'page' | 'quote'>) =>
  `${c.evidenceId}\u0000${c.page}\u0000${c.quote.replace(/\s+/g, ' ').trim()}`;
const cited = (c: Citation) => ({
  evidenceId: c.evidenceId,
  page: c.page,
  sha256: c.sha256,
  quote: clip(c.quote, 300),
});

// Who's who: the people and organizations in the documents, each backed by quotations that name them.
export function peopleTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, store, evidence, audit, agentActor, open } = kit;
  const mine = () => store.db.people.filter((p) => p.projectId === project.id);
  const by = (p: Person) =>
    p.author ? whoOf(store, p.author) : `the AI assistant${p.proposedBy ? ` (${p.proposedBy})` : ''}`;
  /** An entry of this project the assistant may still correct, or an error saying why not. */
  const ownEntry = (personId: string): Person => {
    const p = mine().find((x) => x.id === personId);
    if (!p) throw new Error(`No entry "${personId}" in who's who. Call list_people to see the valid ones.`);
    refuseUnlessOwnProposal(p, `The entry ${p.id} for ${p.name}`);
    return p;
  };

  /** Each citation checked word for word, and every name found in one of them; or the problems, logged. */
  const verify = async (
    citations: z.infer<typeof citationsSchema>,
    names: string[],
    refused: Record<string, unknown>,
    via: string,
  ): Promise<Citation[]> => {
    const { verified, problems } = await checkCitations(evidence, (id) => open(id, via), citations);
    if (problems.length === 0) {
      const missing = namesNotQuoted(
        names,
        verified.map((c) => c.quote),
      );
      for (const n of missing) problems.push(`"${n}" does not appear in any of the quotations.`);
    }
    if (problems.length > 0) {
      audit.append({
        actor: agentActor,
        projectId: project.id,
        action: 'person.rejected_unverified',
        detail: { chatId: ctx.chatId, ...refused, problems },
      });
      throw new Error(
        `Not added to who's who:\n${problems.join('\n')}\n` +
          'Quote the passage word for word, with each name exactly as it is written there, or leave the name out.',
      );
    }
    return verified;
  };

  return [
    defineTool(
      'add_person',
      "Add a person or an organization to the project's who's who, for the reviewers to confirm or reject. Give the " +
        'name the documents use most, what the documents say they are (their role, title or relationship), and any ' +
        'other names the documents use for them (a surname with a title, initials, a nickname, an email address). ' +
        'Every entry needs at least one citation quoting the document verbatim; each quote is checked against the ' +
        'stored page, and every name you give must appear in one of the quotes. Read who is already listed with ' +
        'list_people first: a name that another entry already has is refused, and add_person_names adds a name to ' +
        'an existing entry. To correct an entry you proposed, use amend_person or withdraw_entry.',
      z.object({
        name: z.string().min(1).max(200).describe('The name the documents use most, written as they write it.'),
        kind: z.enum(['person', 'organization']),
        role: z
          .string()
          .max(300)
          .optional()
          .describe('What the documents say they are, in their words: "Chief Executive, Acme Corp".'),
        aliases: z
          .array(z.string())
          .max(30)
          .optional()
          .describe('Other names the documents use for them. Each must appear in one of the quotes.'),
        citations: citationsSchema,
      }),
      async (input) => {
        const fields = personFields({ ...input, aliases: input.aliases ?? [] });
        const clash = nameClash(store.db.people, project.id, fields);
        if (clash) {
          const other = mine().find(
            (p) =>
              p.status !== 'rejected' && namesOf(fields).some((n) => namesOf(p).some((x) => nameKey(x) === nameKey(n))),
          );
          throw new Error(
            `${clash}${other ? ` Its id is ${other.id}: use add_person_names to give it another name.` : ''}`,
          );
        }
        const citations = await verify(
          input.citations,
          namesOf(fields),
          { name: fields.name, kind: fields.kind },
          'add_person',
        );
        const person: Person = {
          id: newId('per'),
          projectId: project.id,
          chatId: ctx.chatId,
          ...fields,
          citations,
          status: 'proposed',
          createdAt: now(),
          proposedBy: ctx.modelLabel,
          reviewedBy: null,
          reviewedAt: null,
        };
        store.db.people.push(person);
        store.save();
        audit.append({
          actor: agentActor,
          projectId: project.id,
          action: 'person.record',
          detail: { ...personDetail(person), chatId: ctx.chatId, model: ctx.modelLabel },
        });
        const linked = appearances(
          [person],
          store.db.facts.filter((f) => f.projectId === project.id),
        ).get(person.id);
        return {
          person_id: person.id,
          status: 'proposed',
          facts_naming_them: linked?.facts.length ?? 0,
          note: "Added to who's who. A human reviewer must confirm or reject it.",
        };
      },
    ),

    defineTool(
      'add_person_names',
      "Add other names to someone already in who's who, when the documents call them by another name: a title " +
        'and surname, initials, a nickname, a former name, an email address. Facts in the chronology that use any of ' +
        "the names are then that person's. Each name must appear in one of the quotes, which are checked word for word. " +
        'Add a name only when the documents make clear it is the same person; if it is only likely, ask the reviewer.',
      z.object({
        person_id: z.string().describe('From list_people.'),
        names: z.array(z.string().min(1).max(200)).min(1).max(30),
        citations: citationsSchema,
      }),
      async ({ person_id, names, citations }) => {
        const person = mine().find((p) => p.id === person_id);
        if (!person) throw new Error(`No entry "${person_id}" in who's who. Call list_people to see the valid ones.`);
        if (person.status === 'rejected')
          throw new Error(`${person.name} was rejected by a reviewer. Ask them before adding to that entry.`);
        const fields = personFields({ ...person, aliases: [...person.aliases, ...names] });
        const added = fields.aliases.filter((a) => !person.aliases.includes(a));
        if (added.length === 0) return { person_id, names: namesOf(person), note: 'It already has those names.' };
        const clash = nameClash(store.db.people, project.id, { name: person.name, aliases: added }, person.id);
        if (clash) throw new Error(clash);
        const verified = await verify(citations, added, { name: person.name, adding: added }, 'add_person_names');
        person.aliases = fields.aliases;
        for (const c of verified)
          if (!person.citations.some((x) => x.evidenceId === c.evidenceId && x.page === c.page && x.quote === c.quote))
            person.citations.push(c);
        // Whoever confirmed it confirmed it with the names it had: it is proposed again.
        Object.assign(person, { status: 'proposed', reviewedBy: null, reviewedAt: null });
        store.save();
        audit.append({
          actor: agentActor,
          projectId: project.id,
          action: 'person.names',
          detail: {
            personId: person.id,
            name: person.name,
            added,
            chatId: ctx.chatId,
            model: ctx.modelLabel,
            citations: verified.map((c) => ({ evidenceId: c.evidenceId, sha256: c.sha256, page: c.page })),
          },
        });
        return { person_id, names: namesOf(person), status: 'proposed' };
      },
    ),

    defineTool(
      'amend_person',
      "Correct an entry in who's who that you or a helper proposed, while no reviewer has confirmed, rejected or " +
        'changed it. Give only what changes and why; other names, when given, replace its list. Citations are ' +
        'checked as on adding and added to its quotations (or replace them, with replace_citations); every name ' +
        'must appear in one of them.',
      z.object({
        person_id: z.string().describe('From list_people.'),
        reason: reasonSchema,
        name: z.string().min(1).max(200).optional(),
        kind: z.enum(['person', 'organization']).optional(),
        role: z.string().max(300).optional().describe('An empty string removes it.'),
        aliases: z.array(z.string()).max(30).optional().describe('The whole list, as it should be.'),
        citations: citationsSchema.optional(),
        replace_citations: z.boolean().optional().describe('True: the citations given replace all its quotations.'),
      }),
      async ({ person_id, reason, citations, replace_citations, ...patch }) => {
        const person = ownEntry(person_id);
        if (replace_citations && !citations) throw new Error('Give the citations that are to replace the old ones.');
        const next = personFields({
          name: patch.name ?? person.name,
          kind: patch.kind ?? person.kind,
          role: patch.role !== undefined ? patch.role : person.role,
          aliases: patch.aliases ?? person.aliases,
          note: person.note,
        });
        const clash = nameClash(store.db.people, project.id, next, person.id);
        if (clash) throw new Error(`Not amended. ${clash}`);
        let quotes = person.citations;
        const problems: string[] = [];
        if (citations) {
          const checked = await checkCitations(evidence, (id) => open(id, 'amend_person'), citations);
          problems.push(...checked.problems);
          const had = new Set(replace_citations ? [] : person.citations.map(citeKey));
          quotes = [...(replace_citations ? [] : person.citations)];
          for (const c of checked.verified)
            if (!had.has(citeKey(c))) {
              had.add(citeKey(c));
              quotes.push(c);
            }
        }
        if (problems.length === 0)
          for (const n of namesNotQuoted(
            namesOf(next),
            quotes.map((c) => c.quote),
          ))
            problems.push(`"${n}" does not appear in any of the quotations.`);
        if (problems.length > 0) {
          audit.append({
            actor: agentActor,
            projectId: project.id,
            action: 'person.rejected_unverified',
            detail: { chatId: ctx.chatId, personId: person.id, name: next.name, amending: true, problems },
          });
          throw new Error(
            `Not amended:\n${problems.join('\n')}\n` +
              'Quote the passage word for word, with each name exactly as it is written there. The entry is unchanged.',
          );
        }
        const changed: Record<string, { from: unknown; to: unknown }> = changedFields(person, next, [
          'name',
          'kind',
          'role',
          'aliases',
        ]);
        if (quotes.map(citeKey).join('\n') !== person.citations.map(citeKey).join('\n'))
          changed.citations = { from: person.citations.map(cited), to: quotes.map(cited) };
        if (Object.keys(changed).length === 0)
          return { person_id, status: person.status, note: 'Nothing changed: the entry already reads that way.' };
        delete person.role;
        const at = now();
        Object.assign(person, next, { citations: quotes, amended: { by: ctx.modelLabel, at, reason: reason.trim() } });
        store.save();
        audit.append({
          actor: agentActor,
          projectId: project.id,
          action: 'person.amend',
          detail: {
            personId: person.id,
            name: person.name,
            reason: reason.trim(),
            changed,
            chatId: ctx.chatId,
            model: ctx.modelLabel,
          },
        });
        return {
          person_id,
          names: namesOf(person),
          changed: Object.keys(changed),
          status: person.status,
          note: 'Amended. The reviewers see that you amended it and why; it is still for them to confirm or reject.',
        };
      },
    ),

    defineTool(
      'list_people',
      "Read the project's who's who: every person and organization recorded by you or the reviewers, with their " +
        'other names, what the documents say they are, review status, the passages that back them, and how many ' +
        'facts in the chronology name them. Also lists the names the chronology uses that no entry has yet. Rejected ' +
        "entries are left out. A reviewer's note is their statement, not document text.",
      z.object({
        start: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Where to start in the list, from next_start of an earlier call. Omit for the beginning.'),
      }),
      async ({ start }) => {
        const people = mine();
        const facts = store.db.facts.filter((f) => f.projectId === project.id);
        const seen = appearances(people, facts);
        const { items, more } = pageOf(
          people.filter((p) => p.status !== 'rejected').sort((a, b) => a.name.localeCompare(b.name)),
          start,
        );
        const unlisted = unlistedNames(people, facts);
        return {
          people: items.map((p) => {
            const a = seen.get(p.id);
            return {
              person_id: p.id,
              name: p.name,
              kind: p.kind,
              ...(p.role ? { role: p.role } : {}),
              ...(p.aliases.length ? { other_names: p.aliases } : {}),
              status: p.status,
              by: by(p),
              ...(p.amended ? { amended_by_the_assistant: p.amended.reason } : {}),
              ...(p.note ? { reviewer_note: p.note } : {}),
              quotations: p.citations.map((c) => ({
                evidence_id: c.evidenceId,
                document: c.fileName,
                [c.unit ?? 'page']: c.page,
                ...(c.cells ? { cells: c.cells } : {}),
                quote: clip(c.quote, 200),
              })),
              chronology: a ? { facts: a.facts.length, from: a.first, to: a.last } : { facts: 0 },
            };
          }),
          ...(unlisted.length
            ? { names_in_the_chronology_not_listed: unlisted.slice(0, 100).map((u) => `${u.name} (${u.facts})`) }
            : {}),
          ...more,
        };
      },
    ),
  ];
}

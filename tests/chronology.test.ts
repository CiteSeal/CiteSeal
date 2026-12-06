import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { chronologyCsv, chronologyHtml } from '../src/main/chronologyReport';
import { EvidenceStore } from '../src/main/evidence';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { describeAudit } from '../src/shared/auditText';
import {
  chronologyGaps,
  compareFacts,
  factDateLabel,
  factWhen,
  factWhenAfter,
  gapLength,
  normalFactDate,
  splitList,
} from '../src/shared/chronology';
import type { Fact } from '../src/shared/types';
import { fixture, tempDir } from './helpers';

const fact = (id: string, date: string, more: Partial<Fact> = {}): Fact => ({
  id,
  projectId: 'proj_1',
  chatId: '',
  date,
  statement: `Event ${id}`,
  people: [],
  issues: [],
  citations: [],
  status: 'proposed',
  createdAt: '2026-12-01T10:00:00.000Z',
  proposedBy: 'm',
  reviewedBy: null,
  reviewedAt: null,
  ...more,
});

describe('dates in the chronology', () => {
  it('takes a year, a month, a day or a day with a time, and nothing else', () => {
    expect(normalFactDate('2019')).toBe('2019');
    expect(normalFactDate(' 2019-3 ')).toBe('2019-03');
    expect(normalFactDate('2019-03-04')).toBe('2019-03-04');
    expect(normalFactDate('2019-3-4 9:05')).toBe('2019-03-04T09:05');
    expect(normalFactDate('2019-03-04T14:30')).toBe('2019-03-04T14:30');
    expect(normalFactDate('2020-02-29')).toBe('2020-02-29');
    for (const bad of [
      '',
      '19',
      '2019-13',
      '2019-02-29',
      '1900-02-29',
      '2019-04-31',
      '2019-03-04 24:00',
      '4 March 2019',
      '03/04/2019',
    ])
      expect(normalFactDate(bad), bad).toBeNull();
  });

  it('reads as words, with "About" for a hedged date and both ends of a period', () => {
    expect(factDateLabel('2019')).toBe('2019');
    expect(factDateLabel('2019-03')).toBe('March 2019');
    expect(factDateLabel('2019-03-04')).toBe('March 4, 2019');
    expect(factDateLabel('2019-03-04T14:30')).toBe('March 4, 2019 at 14:30');
    expect(factWhen({ date: '2019-03', approximate: true })).toBe('About March 2019');
    expect(factWhen({ date: '2019-03-04', until: '2019-03-09' })).toBe('March 4, 2019 to March 9, 2019');
  });

  it('says a day once: a fact on the same day as the one before gives only its time, or nothing', () => {
    const day = { date: '2005-11-05' };
    const at8 = { date: '2005-11-05T08:00' };
    const at1029 = { date: '2005-11-05T10:29' };
    expect(factWhenAfter(day, undefined)).toEqual({ text: 'November 5, 2005', sameDay: false });
    expect(factWhenAfter(day, day)).toEqual({ text: '', sameDay: true });
    expect(factWhenAfter(at8, day)).toEqual({ text: '08:00', sameDay: true });
    expect(factWhenAfter(at1029, at8)).toEqual({ text: '10:29', sameDay: true });
    // The first of a day with a time says it in full, as does a fact of another day.
    expect(factWhenAfter(at8, { date: '2005-11-04' }).text).toBe('November 5, 2005 at 08:00');
    // A period, a hedged date, or a month is always said in full, and so is the fact after it.
    expect(factWhenAfter({ date: '2005-11-05', until: '2005-11-08' }, day).sameDay).toBe(false);
    expect(factWhenAfter({ date: '2005-11-05', approximate: true }, day).text).toBe('About November 5, 2005');
    // A hedged fact of the day still named it, so the fact after it gives only its time.
    expect(factWhenAfter(at8, { date: '2005-11-05', approximate: true })).toEqual({ text: '08:00', sameDay: true });
    expect(factWhenAfter({ date: '2005-11' }, { date: '2005-11' }).sameDay).toBe(false);
  });

  it('sorts a year before its months and a month before its days', () => {
    const sorted = [
      fact('d', '2019-03-04T09:00'),
      fact('b', '2019-03'),
      fact('e', '2020'),
      fact('a', '2019'),
      fact('c', '2019-03-04'),
    ].sort(compareFacts);
    expect(sorted.map((f) => f.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('marks a stretch with nothing on record only when it is long for this chronology', () => {
    const steady = ['2019-01-05', '2019-01-12', '2019-01-20', '2019-01-26', '2019-08-03', '2019-08-10'].map((d, i) =>
      fact(`f${i}`, d),
    );
    expect(chronologyGaps(steady)).toEqual([
      { afterId: 'f3', beforeId: 'f4', from: '2019-01-26', to: '2019-08-03', days: 188 },
    ]);
    // A period that runs over the quiet months fills them.
    const covered = steady.map((f) => (f.id === 'f2' ? { ...f, until: '2019-07-30' } : f));
    expect(chronologyGaps(covered)).toEqual([]);
    // Facts a year apart are the usual pace: no gap is marked between them.
    expect(chronologyGaps(['2015', '2016', '2017', '2018'].map((d, i) => fact(`y${i}`, d)))).toEqual([]);
    expect(gapLength(45)).toBe('45 days');
    expect(gapLength(188)).toBe('about 6 months');
    expect(gapLength(1100)).toBe('about 3 years');
  });

  it('splits a typed list at commas, dropping empties and repeats', () => {
    expect(splitList(' Ana Diaz, Acme Corp,, ana diaz ,\nNorthwind ')).toEqual(['Ana Diaz', 'Acme Corp', 'Northwind']);
  });
});

describe('the chronology', () => {
  const LETTER =
    'Northwind Logistics Ltd\n\n' +
    'On 4 March 2019 Ana Diaz signed the master services agreement on behalf of Acme Corp.\n\n' +
    'The first invoice, for 48,500 USD, was paid on 2 April 2019.\n';

  const setup = async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    fx.drive.put('/Case/letter.txt', LETTER);
    const saved: string[] = [];
    let printed = '';
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async (name) => {
        const file = path.join(dir, name);
        saved.push(file);
        return file;
      },
      connectorFor: () => fx.drive,
      publicIp: async () => null,
      clientInfo: () => ({ ip: ['10.0.0.9'], host: 'laptop' }),
      freeze: async (html) => {
        printed = html;
        return Buffer.from('%PDF-1.7 chronology');
      },
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const letter = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: fx.drive,
      fileRef: '/Case/letter.txt',
      actor: store.db.workspace.currentMemberId,
    });
    const tools = createTools({
      project: store.db.projects[0],
      chatId: 'chat_1',
      memberId: store.db.workspace.currentMemberId,
      modelLabel: 'Claude / claude-opus-5-5',
      store,
      evidence,
      audit,
      connectorFor: () => fx.drive,
    });
    const run = async (name: string, input: unknown) =>
      JSON.parse(await tools.find((t) => t.spec.name === name)!.execute(input)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the JSON reply is read loosely by the test
    const names = {
      evidence: (id: string) => store.db.evidence.find((e) => e.id === id)?.name,
      member: (id: string) => store.db.workspace.members.find((m) => m.id === id)?.name,
    };
    const sentences = () => audit.readAll().map((e) => describeAudit(e, names));
    return { api, store, audit, project, letter, run, saved, printed: () => printed, sentences };
  };

  it("keeps a person's fact only when its quote is on the page, and starts it confirmed in their name", async () => {
    const { api, audit, project, letter, sentences } = await setup();
    const input = {
      date: '2019-03-04',
      statement: 'Ana Diaz signed the agreement for Acme.',
      people: ['Ana Diaz', ' Acme Corp ', 'ana diaz'],
      issues: ['Formation'],
      citations: [{ evidenceId: letter.id, page: 1, quote: 'Ana Diaz signed the master services agreement' }],
    };
    await expect(
      api.addFact(project.id, { ...input, citations: [{ ...input.citations[0], quote: 'Ana Diaz signed the lease' }] }),
    ).rejects.toThrow(/does not appear word for word on section 1/);
    await expect(api.addFact(project.id, { ...input, date: '4 March 2019' })).rejects.toThrow(/not a date/);
    await expect(api.addFact(project.id, { ...input, until: '2019-03-01' })).rejects.toThrow(/before its start/);
    await expect(api.addFact(project.id, { ...input, statement: '  ' })).rejects.toThrow(/Say what happened/);
    expect(await api.listFacts(project.id)).toEqual([]);

    const saved = await api.addFact(project.id, input);
    expect(saved).toMatchObject({
      date: '2019-03-04',
      people: ['Ana Diaz', 'Acme Corp'],
      status: 'confirmed',
      author: saved.reviewedBy,
      chatId: '',
      citations: [{ evidenceId: letter.id, page: 1, unit: 'section', sha256: letter.sha256 }],
    });
    // A fact from what a person knows, with no document behind it.
    const told = await api.addFact(project.id, {
      date: '2019-02',
      approximate: true,
      statement: 'Counsel says negotiations began.',
      people: [],
      issues: [],
      citations: [],
    });
    expect((await api.listFacts(project.id)).map((f) => f.id)).toEqual([told.id, saved.id]);
    const logged = audit.readAll().filter((e) => e.action === 'fact.record');
    expect(logged.map((e) => [e.detail.by, (e.detail.citations as unknown[]).length])).toEqual([
      ['person', 1],
      ['person', 0],
    ]);
    expect(sentences()).toContain(
      `Owner added to the chronology, under March 4, 2019: “Ana Diaz signed the agreement for Acme.”, citing “${letter.name}” p. 1.`,
    );
    expect(sentences()).toContain(
      'Owner added to the chronology, under about February 2019: “Counsel says negotiations began.”, with no quotation.',
    );
    expect(sentences()).toContain('Owner opened “letter.txt” (to check a quote for the chronology).');
  });

  it("puts someone else's fact back to proposed when it is changed, and keeps a person's own confirmed", async () => {
    const { api, store, audit, project, letter, run } = await setup();
    const proposed = await run('add_to_chronology', {
      date: '2019-04',
      statement: 'Acme paid the first invoice.',
      citations: [{ evidence_id: letter.id, page: 1, quote: 'was paid on 2 April 2019' }],
    });
    await api.setFactStatus(proposed.fact_id, 'confirmed');
    const changed = await api.editFact(proposed.fact_id, { date: '2019-04-02', people: ['Acme Corp'] });
    expect(changed).toMatchObject({ date: '2019-04-02', people: ['Acme Corp'], status: 'proposed', reviewedBy: null });
    expect(changed.edited?.by).toBe(store.db.workspace.currentMemberId);
    expect(audit.readAll().at(-1)).toMatchObject({
      action: 'fact.edit',
      detail: {
        changed: { date: { from: '2019-04', to: '2019-04-02' }, people: { from: [], to: ['Acme Corp'] } },
        status: 'proposed',
      },
    });
    // Nothing changed: nothing is written.
    const entries = audit.readAll().length;
    await api.editFact(proposed.fact_id, { date: '2019-04-02' });
    expect(audit.readAll().length).toBe(entries);

    const mine = await api.addFact(project.id, {
      date: '2019-03-04',
      statement: 'Signed.',
      people: [],
      issues: [],
      citations: [],
    });
    expect(await api.editFact(mine.id, { statement: 'The agreement was signed.', until: '' })).toMatchObject({
      status: 'confirmed',
      reviewedBy: mine.author,
    });
    await expect(api.editFact(mine.id, { date: '2019-02-30' })).rejects.toThrow(/not a date/);
  });

  it('lets the assistant propose events only with checked quotes, once each, and read them back by date and person', async () => {
    const { store, audit, letter, run, sentences } = await setup();
    const signed = {
      date: '2019-03-04',
      statement: 'Ana Diaz signed the master services agreement for Acme.',
      people: ['Ana Diaz', 'Acme Corp'],
      issues: ['Formation'],
      citations: [{ evidence_id: letter.id, page: 1, quote: 'signed the master   services\nagreement' }],
    };
    await expect(
      run('add_to_chronology', {
        ...signed,
        citations: [{ ...signed.citations[0], quote: 'signed the lease agreement' }],
      }),
    ).rejects.toThrow(/Not added to the chronology because citations could not be verified/);
    await expect(
      run('add_to_chronology', { ...signed, citations: [{ ...signed.citations[0], page: 3 }] }),
    ).rejects.toThrow(/has no section 3/);
    await expect(run('add_to_chronology', { ...signed, date: 'March 2019' })).rejects.toThrow(/not a date/);
    expect(store.db.facts).toEqual([]);
    expect(audit.readAll().filter((e) => e.action === 'fact.rejected_unverified')).toHaveLength(2);

    const out = await run('add_to_chronology', signed);
    expect(out).toMatchObject({ date: '2019-03-04', status: 'proposed' });
    expect(store.db.facts[0]).toMatchObject({
      chatId: 'chat_1',
      proposedBy: 'Claude / claude-opus-5-5',
      status: 'proposed',
    });
    expect(audit.readAll().at(-1)).toMatchObject({
      action: 'fact.record',
      actor: `agent:${store.db.workspace.currentMemberId}`,
      detail: { factId: out.fact_id, model: 'Claude / claude-opus-5-5', people: ['Ana Diaz', 'Acme Corp'] },
    });
    expect(sentences().at(-1)).toMatch(/^The AI assistant .* added to the chronology, under March 4, 2019:/);
    // The same event again is refused, so a second pass over the documents does not double the chronology.
    await expect(run('add_to_chronology', { ...signed, statement: 'Signed again.' })).rejects.toThrow(
      /Already in the chronology/,
    );

    await run('add_to_chronology', {
      date: '2019-04-02',
      statement: 'The first invoice was paid.',
      issues: ['Payment'],
      citations: [{ evidence_id: letter.id, page: 1, quote: 'was paid on 2 April 2019' }],
    });
    const all = await run('list_chronology', {});
    expect(all.events.map((e: { date: string }) => e.date)).toEqual(['2019-03-04', '2019-04-02']);
    expect(all.issues_in_use).toEqual(['Formation', 'Payment']);
    expect((await run('list_chronology', { from: '2019-04' })).events).toHaveLength(1);
    expect((await run('list_chronology', { to: '2019-03' })).events).toHaveLength(1);
    expect((await run('list_chronology', { person: 'diaz' })).events[0].statement).toMatch(/Ana Diaz/);
    expect((await run('list_chronology', { issue: 'payment' })).events[0].date).toBe('2019-04-02');
    store.db.facts[1].status = 'rejected';
    expect((await run('list_chronology', {})).total).toBe(1);
    expect((await run('list_chronology', { include_rejected: true })).total).toBe(2);
  });

  it('confirms many facts at once, logging each, and undoes them the same way', async () => {
    const { api, audit, project, letter, run, sentences } = await setup();
    const ids: string[] = [];
    for (const [date, quote] of [
      ['2019-03-04', 'Ana Diaz signed the master services agreement'],
      ['2019-04-02', 'was paid on 2 April 2019'],
    ])
      ids.push(
        (
          await run('add_to_chronology', {
            date,
            statement: `Event on ${date}.`,
            citations: [{ evidence_id: letter.id, page: 1, quote }],
          })
        ).fact_id,
      );
    expect(await api.setFactsStatus(project.id, [...ids, 'fct_elsewhere'], 'confirmed')).toBe(2);
    expect((await api.listFacts(project.id)).map((f) => f.status)).toEqual(['confirmed', 'confirmed']);
    const logged = audit.readAll().filter((e) => e.action === 'fact.review');
    expect(logged.map((e) => [e.detail.factId, e.detail.together])).toEqual([
      [ids[0], 2],
      [ids[1], 2],
    ]);
    expect(sentences().at(-1)).toBe('Owner marked a fact in the chronology as confirmed, one of 2 marked together.');
    // Facts already in that state are left alone.
    expect(await api.setFactsStatus(project.id, ids, 'confirmed')).toBe(0);
    expect(await api.setFactsStatus(project.id, ids, 'proposed')).toBe(2);
    expect((await api.listFacts(project.id)).every((f) => f.status === 'proposed' && f.reviewedBy === null)).toBe(true);
  });

  it('lets the assistant correct an event it proposed, checking new quotes, and keeps what it said before', async () => {
    const { store, audit, letter, run, sentences } = await setup();
    const { fact_id } = await run('add_to_chronology', {
      date: '2019-03',
      statement: 'Ana Diaz signed and sealed the agreement for Acme.',
      issues: ['DNB and crime lab'],
      citations: [{ evidence_id: letter.id, page: 1, quote: 'Ana Diaz signed the master services agreement' }],
    });
    const fact = () => store.db.facts.find((f) => f.id === fact_id)!;

    // A quote not on the page is refused as on adding, and the event is left as it was.
    const before = structuredClone(fact());
    await expect(
      run('amend_chronology_event', {
        fact_id,
        reason: 'The quote should show the date.',
        date: '2019-03-04',
        citations: [{ evidence_id: letter.id, page: 1, quote: 'On 4 March 2019 Ana Diaz sealed' }],
      }),
    ).rejects.toThrow(/Not amended because citations could not be verified[\s\S]*The event is unchanged/);
    expect(fact()).toEqual(before);
    expect(audit.readAll().at(-1)).toMatchObject({
      action: 'fact.rejected_unverified',
      detail: { factId: fact_id, amending: true },
    });

    const out = await run('amend_chronology_event', {
      fact_id,
      reason: 'The document does not say the agreement was sealed, and the issue label was misspelled.',
      date: '2019-03-04',
      statement: 'Ana Diaz signed the agreement for Acme.',
      issues: ['DNA and crime lab'],
      citations: [{ evidence_id: letter.id, page: 1, quote: 'On 4 March 2019 Ana Diaz signed' }],
    });
    expect(out).toMatchObject({ fact_id, status: 'proposed', changed: ['date', 'statement', 'issues', 'citations'] });
    expect(fact()).toMatchObject({
      date: '2019-03-04',
      statement: 'Ana Diaz signed the agreement for Acme.',
      issues: ['DNA and crime lab'],
      status: 'proposed',
      amended: { by: 'Claude / claude-opus-5-5', reason: expect.stringMatching(/^The document does not say/) },
    });
    expect(fact().citations.map((c) => c.quote)).toEqual([
      'Ana Diaz signed the master services agreement',
      'On 4 March 2019 Ana Diaz signed',
    ]);
    expect(fact().edited).toBeUndefined();
    const logged = audit.readAll().at(-1)!;
    expect(logged).toMatchObject({
      action: 'fact.amend',
      actor: `agent:${store.db.workspace.currentMemberId}`,
      detail: {
        factId: fact_id,
        model: 'Claude / claude-opus-5-5',
        changed: {
          date: { from: '2019-03', to: '2019-03-04' },
          statement: { from: 'Ana Diaz signed and sealed the agreement for Acme.' },
          issues: { from: ['DNB and crime lab'], to: ['DNA and crime lab'] },
        },
      },
    });
    expect(sentences().at(-1)).toMatch(
      /^The AI assistant .* amended an entry it had proposed in the chronology: its date, statement, issues and quotations; it said “Ana Diaz signed and sealed the agreement for Acme\.”\. Its reason: “The document does not say/,
    );
    expect((await run('list_chronology', {})).events[0].amended_by_the_assistant).toMatch(/misspelled/);

    // The quotations can be replaced, each checked; the same wording again changes nothing.
    await run('amend_chronology_event', {
      fact_id,
      reason: 'One quotation is enough.',
      citations: [{ evidence_id: letter.id, page: 1, quote: 'On 4 March 2019 Ana Diaz signed' }],
      replace_citations: true,
    });
    expect(fact().citations.map((c) => c.quote)).toEqual(['On 4 March 2019 Ana Diaz signed']);
    const entries = audit.readAll().length;
    expect(
      await run('amend_chronology_event', { fact_id, reason: 'Again.', statement: fact().statement }),
    ).toMatchObject({ note: expect.stringMatching(/Nothing changed/) });
    expect(audit.readAll().length).toBe(entries);
  });

  it('lets the assistant withdraw an event it entered twice, setting it aside with its reason', async () => {
    const { store, audit, letter, run, sentences } = await setup();
    const first = await run('add_to_chronology', {
      date: '2019-03-04',
      statement: 'Ana Diaz signed the agreement.',
      citations: [{ evidence_id: letter.id, page: 1, quote: 'Ana Diaz signed the master services agreement' }],
    });
    const twice = await run('add_to_chronology', {
      date: '2019-03-04',
      statement: 'The agreement was signed.',
      citations: [{ evidence_id: letter.id, page: 1, quote: 'On 4 March 2019 Ana Diaz signed' }],
    });
    // Amending it into the same event as another is refused: that is what withdrawing is for.
    await expect(
      run('amend_chronology_event', {
        fact_id: twice.fact_id,
        reason: 'Same quote.',
        citations: [{ evidence_id: letter.id, page: 1, quote: 'Ana Diaz signed the master services agreement' }],
      }),
    ).rejects.toThrow(/same event as .*withdraw this one/);

    await run('withdraw_entry', {
      id: twice.fact_id,
      reason: `The same event is already ${first.fact_id}.`,
    });
    const gone = store.db.facts.find((f) => f.id === twice.fact_id)!;
    expect(gone).toMatchObject({
      status: 'rejected',
      reviewedBy: null,
      withdrawn: { by: 'Claude / claude-opus-5-5', reason: `The same event is already ${first.fact_id}.` },
    });
    expect(store.db.facts).toHaveLength(2);
    expect(audit.readAll().at(-1)).toMatchObject({
      action: 'fact.withdraw',
      detail: { factId: twice.fact_id, statement: 'The agreement was signed.' },
    });
    expect(sentences().at(-1)).toMatch(
      /withdrew an entry it had proposed in the chronology, “The agreement was signed\.”\. Its reason: “The same event/,
    );
    expect((await run('list_chronology', {})).total).toBe(1);
    expect((await run('list_chronology', { include_rejected: true })).events[1].withdrawn_by_the_assistant).toMatch(
      /already/,
    );
    await expect(run('withdraw_entry', { id: twice.fact_id, reason: 'Again.' })).rejects.toThrow(
      /already been withdrawn/,
    );
    const row = chronologyCsv(store.db.facts, store.db.workspace.members)
      .split('\r\n')
      .find((l) => l.includes(twice.fact_id));
    expect(row).toContain('withdrawn by the assistant (Claude / claude-opus-5-5)');
  });

  it('never lets the assistant change or withdraw what a person wrote, confirmed, rejected or changed', async () => {
    const { api, project, letter, run } = await setup();
    const propose = async (date: string, quote: string) =>
      (
        await run('add_to_chronology', {
          date,
          statement: `Event on ${date}.`,
          citations: [{ evidence_id: letter.id, page: 1, quote }],
        })
      ).fact_id as string;
    const confirmed = await propose('2019-03-04', 'Ana Diaz signed the master services agreement');
    await api.setFactStatus(confirmed, 'confirmed');
    const rejected = await propose('2019-04-02', 'was paid on 2 April 2019');
    await api.setFactStatus(rejected, 'rejected');
    const changed = await propose('2019-03', 'On 4 March 2019 Ana Diaz signed');
    await api.editFact(changed, { statement: 'A reviewer reworded it.' });
    const written = await api.addFact(project.id, {
      date: '2019-02',
      statement: 'Counsel says negotiations began.',
      people: [],
      issues: [],
      citations: [],
    });
    const cases: [string, RegExp][] = [
      [confirmed, /confirmed by a reviewer/],
      [rejected, /rejected by a reviewer/],
      [changed, /changed by a reviewer/],
      [written.id, /written by a reviewer/],
    ];
    for (const [fact_id, why] of cases) {
      await expect(run('amend_chronology_event', { fact_id, reason: 'Wrong.', statement: 'Other.' })).rejects.toThrow(
        why,
      );
      await expect(run('withdraw_entry', { id: fact_id, reason: 'Wrong.' })).rejects.toThrow(why);
    }
    const facts = await api.listFacts(project.id);
    expect(facts.find((f) => f.id === confirmed)?.status).toBe('confirmed');
    expect(facts.find((f) => f.id === changed)?.statement).toBe('A reviewer reworded it.');
    expect(facts.some((f) => f.amended || f.withdrawn)).toBe(false);
  });

  it("lets the assistant correct or withdraw its own entry in who's who, and only its own", async () => {
    const { api, store, audit, letter, run, sentences } = await setup();
    const { person_id } = await run('add_person', {
      name: 'Ana Diaz',
      kind: 'organization',
      citations: [{ evidence_id: letter.id, page: 1, quote: 'Ana Diaz signed the master services agreement' }],
    });
    await expect(
      run('amend_person', { person_id, reason: 'She has another name.', aliases: ['Ms. Diaz'] }),
    ).rejects.toThrow(/"Ms. Diaz" does not appear in any of the quotations[\s\S]*The entry is unchanged/);
    await run('amend_person', {
      person_id,
      reason: 'She is a person, not an organization.',
      kind: 'person',
      role: 'signed for Acme Corp',
    });
    expect(store.db.people[0]).toMatchObject({
      kind: 'person',
      role: 'signed for Acme Corp',
      status: 'proposed',
      amended: { reason: 'She is a person, not an organization.' },
    });
    expect(audit.readAll().at(-1)).toMatchObject({
      action: 'person.amend',
      detail: { personId: person_id, changed: { kind: { from: 'organization', to: 'person' } } },
    });
    expect(sentences().at(-1)).toMatch(
      /amended the entry it had proposed for “Ana Diaz” in who's who: its kind and role/,
    );

    const { person_id: acme } = await run('add_person', {
      name: 'Acme Corp',
      kind: 'organization',
      citations: [{ evidence_id: letter.id, page: 1, quote: 'on behalf of Acme Corp' }],
    });
    await api.setPersonStatus(acme, 'confirmed');
    await expect(run('withdraw_entry', { id: acme, reason: 'Wrong.' })).rejects.toThrow(/confirmed by a reviewer/);
    await run('withdraw_entry', { id: person_id, reason: 'The documents name her only once.' });
    expect(store.db.people.find((p) => p.id === person_id)).toMatchObject({ status: 'rejected', reviewedBy: null });
    expect(audit.readAll().at(-1)).toMatchObject({ action: 'person.withdraw', detail: { personId: person_id } });
  });

  it('shows on the document the facts that quote it', async () => {
    const { api, project, letter, run } = await setup();
    await run('add_to_chronology', {
      date: '2019-04-02',
      statement: 'The first invoice was paid.',
      citations: [{ evidence_id: letter.id, page: 1, quote: 'was paid on 2 April 2019' }],
    });
    expect((await api.viewDocument(project.id, letter.id)).facts).toMatchObject([
      { date: '2019-04-02', statement: 'The first invoice was paid.', page: 1, quote: 'was paid on 2 April 2019' },
    ]);
  });

  it('exports the chronology as a spreadsheet and as a PDF, each logged with its fingerprint', async () => {
    const { api, audit, project, letter, run, printed } = await setup();
    await run('add_to_chronology', {
      date: '2019-04-02',
      statement: 'Acme paid "the first invoice", for 48,500 USD.',
      people: ['Acme Corp'],
      citations: [{ evidence_id: letter.id, page: 1, quote: 'The first invoice, for 48,500 USD' }],
    });
    const csv = await api.exportChronology(project.id, 'csv');
    const text = fs.readFileSync(csv!.file, 'utf8');
    expect(text.startsWith('\uFEFFDate,Until,Approximate,When,What happened')).toBe(true);
    expect(text).toContain('2019-04-02,,,"April 2, 2019","Acme paid ""the first invoice"", for 48,500 USD.",Acme Corp');
    expect(text).toContain(letter.sha256);
    expect(audit.readAll().at(-1)).toMatchObject({
      action: 'chronology.export',
      detail: { format: 'csv', sha256: csv!.sha256, facts: 1 },
    });

    const pdf = await api.exportChronology(project.id, 'pdf');
    expect(fs.readFileSync(pdf!.file, 'utf8')).toBe('%PDF-1.7 chronology');
    expect(printed()).toContain('April 2, 2019');
    expect(printed()).toContain('“The first invoice, for 48,500 USD”');
    expect(printed()).toContain('not yet reviewed by a person');
  });

  it('prints a long stretch with nothing on record, and lists rejected facts apart', () => {
    const facts = ['2019-01-05', '2019-01-12', '2019-01-20', '2019-01-26', '2019-08-03'].map((d, i) =>
      fact(`f${i}`, d),
    );
    facts.push(fact('r', '2019-05-01', { status: 'rejected', statement: 'A meeting that did not happen.' }));
    const html = chronologyHtml({
      project: {
        id: 'proj_1',
        name: 'Acme',
        description: '',
        createdAt: '',
        createdBy: '',
        memberIds: [],
        sources: [],
      },
      facts,
      members: [],
      exportedAt: '2026-12-02T10:00:00.000Z',
      exportedBy: 'Olive',
    });
    expect(html).toContain('Nothing on record between January 26, 2019 and August 3, 2019 (about 6 months).');
    expect(html).toContain('<h3>Rejected (1)</h3>');
    expect(chronologyCsv(facts, []).split('\r\n')).toHaveLength(facts.length + 2);
  });
});

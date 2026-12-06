import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { peopleTable } from '../src/main/chronologyReport';
import { EvidenceStore } from '../src/main/evidence';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { describeAudit } from '../src/shared/auditText';
import { appearances, nameIndex, nameKey, unlistedNames } from '../src/shared/people';
import type { Fact, Person } from '../src/shared/types';
import { fixture, tempDir } from './helpers';

const person = (id: string, name: string, aliases: string[] = [], more: Partial<Person> = {}): Person => ({
  id,
  projectId: 'proj_1',
  chatId: '',
  name,
  kind: 'person',
  aliases,
  citations: [],
  status: 'confirmed',
  createdAt: '2026-12-01T10:00:00.000Z',
  proposedBy: 'm',
  reviewedBy: null,
  reviewedAt: null,
  ...more,
});
const fact = (id: string, date: string, people: string[], more: Partial<Fact> = {}): Fact => ({
  id,
  projectId: 'proj_1',
  chatId: '',
  date,
  statement: `Event ${id}`,
  people,
  issues: [],
  citations: [],
  status: 'proposed',
  createdAt: '2026-12-01T10:00:00.000Z',
  proposedBy: 'm',
  reviewedBy: null,
  reviewedAt: null,
  ...more,
});

describe("matching the chronology's names to who's who", () => {
  it('finds a person by any of their names, whatever the capitals and spacing, and ignores rejected entries', () => {
    const people = [
      person('p1', 'Ana Diaz', ['Ms. Diaz', 'A.  Diaz']),
      person('p2', 'Tom Becker', [], { status: 'rejected' }),
    ];
    const index = nameIndex(people);
    expect(index.get(nameKey('ms. DIAZ'))?.id).toBe('p1');
    expect(index.get(nameKey('a. diaz'))?.id).toBe('p1');
    expect(index.get(nameKey('Tom Becker'))).toBeUndefined();

    const facts = [
      fact('f2', '2019-11-18', ['Ms. Diaz']),
      fact('f1', '2019-01-14', ['Ana Diaz', 'Peter Okafor'], { issues: ['Formation'] }),
      fact('f3', '2019-03-04', ['ana diaz', 'Tom Becker'], { until: '2019-12-31' }),
      fact('f4', '2020-01-01', ['Ana Diaz'], { status: 'rejected' }),
    ];
    const a = appearances(people, facts).get('p1')!;
    expect(a.facts.map((f) => f.id)).toEqual(['f1', 'f3', 'f2']);
    expect([a.first, a.last, a.issues]).toEqual(['2019-01-14', '2019-12-31', ['Formation']]);
    expect(unlistedNames(people, facts)).toEqual([
      { name: 'Peter Okafor', facts: 1 },
      { name: 'Tom Becker', facts: 1 },
    ]);
  });
});

describe("who's who", () => {
  const MINUTES =
    'ACME CORP\nMinutes of the board meeting held on 4 March 2019\n\n' +
    'Present: Ana Diaz (Chief Executive), Tom Becker (Chief Financial Officer)\n\n' +
    'Ms. Diaz thanked the board. The board approved the agreement with Northwind Logistics Ltd.\n';

  const setup = async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    fx.drive.put('/Case/minutes.txt', MINUTES);
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => null,
      connectorFor: () => fx.drive,
      publicIp: async () => null,
      clientInfo: () => ({ ip: ['10.0.0.9'], host: 'laptop' }),
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const minutes = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: fx.drive,
      fileRef: '/Case/minutes.txt',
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
    return { api, store, audit, project, minutes, run, sentences };
  };

  it("keeps a reviewer's entry only when its quote is on the page, and never two entries with one name", async () => {
    const { api, project, minutes, sentences } = await setup();
    const ana = {
      name: 'Ana Diaz',
      kind: 'person' as const,
      role: 'Chief Executive, Acme Corp',
      aliases: ['Ms. Diaz', 'ms. diaz', ' '],
      citations: [{ evidenceId: minutes.id, page: 1, quote: 'Ana Diaz (Chief Executive)' }],
    };
    await expect(
      api.addPerson(project.id, {
        ...ana,
        citations: [{ ...ana.citations[0], quote: 'Ana Diaz (Chief Operating Officer)' }],
      }),
    ).rejects.toThrow(/does not appear word for word/);
    await expect(api.addPerson(project.id, { ...ana, name: ' ' })).rejects.toThrow(/Give the name/);
    const saved = await api.addPerson(project.id, ana);
    expect(saved).toMatchObject({ aliases: ['Ms. Diaz'], status: 'confirmed', author: saved.reviewedBy });
    await expect(api.addPerson(project.id, { ...ana, name: 'MS. DIAZ', aliases: [] })).rejects.toThrow(
      /"MS. DIAZ" is already a name of Ana Diaz/,
    );
    await expect(api.addPerson(project.id, { ...ana, aliases: [] })).rejects.toThrow(
      /Ana Diaz is already in who's who/,
    );
    expect(sentences()).toContain(
      `Owner added “Ana Diaz” to who's who as “Chief Executive, Acme Corp”, also named “Ms. Diaz”, citing “minutes.txt” p. 1.`,
    );

    // A rejected entry frees its names; bringing it back while another has them is refused.
    await api.setPersonStatus(saved.id, 'rejected');
    const again = await api.addPerson(project.id, { ...ana, aliases: [] });
    await expect(api.setPersonStatus(saved.id, 'confirmed')).rejects.toThrow(/Ana Diaz is already in who's who/);
    expect((await api.listPeople(project.id)).map((p) => [p.name, p.status])).toEqual([
      ['Ana Diaz', 'rejected'],
      ['Ana Diaz', 'confirmed'],
    ]);
    expect(again.id).not.toBe(saved.id);
  });

  it("merges a name into someone else's entry, which goes back to proposed, while a note alone does not", async () => {
    const { api, minutes, run, store } = await setup();
    const out = await run('add_person', {
      name: 'Tom Becker',
      kind: 'person',
      role: 'Chief Financial Officer',
      citations: [{ evidence_id: minutes.id, page: 1, quote: 'Tom Becker (Chief Financial Officer)' }],
    });
    await api.setPersonStatus(out.person_id, 'confirmed');
    const noted = await api.editPerson(out.person_id, { note: 'Left Acme in 2020, per counsel.' });
    expect(noted).toMatchObject({ status: 'confirmed', note: 'Left Acme in 2020, per counsel.' });
    const merged = await api.editPerson(out.person_id, { aliases: ['T. Becker'] });
    expect(merged).toMatchObject({ aliases: ['T. Becker'], status: 'proposed', reviewedBy: null });
    expect(merged.edited?.by).toBe(store.db.workspace.currentMemberId);
    await expect(api.editPerson(out.person_id, { name: '' })).rejects.toThrow(/Give the name/);
  });

  it('lets the assistant add someone only with quotes that hold every name it gives, and add names it can show', async () => {
    const { store, audit, minutes, run, sentences } = await setup();
    const ana = {
      name: 'Ana Diaz',
      kind: 'person',
      role: 'Chief Executive',
      aliases: ['Ms. Diaz'],
      citations: [{ evidence_id: minutes.id, page: 1, quote: 'Present: Ana Diaz (Chief Executive)' }],
    };
    // "Ms. Diaz" is in the document, but not in the passage quoted.
    await expect(run('add_person', ana)).rejects.toThrow(/"Ms. Diaz" does not appear in any of the quotations/);
    await expect(
      run('add_person', {
        ...ana,
        citations: [{ ...ana.citations[0], quote: 'Present: Ana Diaz (Chief Executive Officer)' }],
      }),
    ).rejects.toThrow(/does not appear word for word/);
    expect(store.db.people).toEqual([]);
    expect(audit.readAll().filter((e) => e.action === 'person.rejected_unverified')).toHaveLength(2);

    const out = await run('add_person', { ...ana, aliases: [] });
    expect(out).toMatchObject({ status: 'proposed', facts_naming_them: 0 });
    await expect(run('add_person', { ...ana, aliases: [] })).rejects.toThrow(
      new RegExp(`Its id is ${out.person_id}: use add_person_names`),
    );
    await expect(
      run('add_person_names', {
        person_id: out.person_id,
        names: ['Ms. Diaz'],
        citations: [{ evidence_id: minutes.id, page: 1, quote: 'Present: Ana Diaz (Chief Executive)' }],
      }),
    ).rejects.toThrow(/"Ms. Diaz" does not appear/);
    const named = await run('add_person_names', {
      person_id: out.person_id,
      names: ['Ms. Diaz'],
      citations: [{ evidence_id: minutes.id, page: 1, quote: 'Ms. Diaz thanked the board.' }],
    });
    expect(named).toMatchObject({ names: ['Ana Diaz', 'Ms. Diaz'], status: 'proposed' });
    expect(store.db.people[0].citations).toHaveLength(2);
    expect(sentences().at(-1)).toMatch(/added “Ms. Diaz” as other names of “Ana Diaz” in who's who, citing/);

    // The chronology names her both ways, and once by a name nobody has yet.
    store.db.facts.push(
      fact('f1', '2019-03-04', ['Ana Diaz'], { projectId: store.db.projects[0].id }),
      fact('f2', '2019-03-05', ['MS. DIAZ', 'Ruth Lam'], { projectId: store.db.projects[0].id }),
    );
    const listed = await run('list_people', {});
    expect(listed.people[0]).toMatchObject({
      name: 'Ana Diaz',
      other_names: ['Ms. Diaz'],
      chronology: { facts: 2, from: '2019-03-04', to: '2019-03-05' },
    });
    expect(listed.names_in_the_chronology_not_listed).toEqual(['Ruth Lam (1)']);
  });

  it('prints who is who in the report with the facts that name them', () => {
    const people = [
      person('p1', 'Ana Diaz', ['Ms. Diaz'], { role: 'Chief Executive' }),
      person('p2', 'Old entry', [], { status: 'rejected' }),
    ];
    const html = peopleTable(people, [fact('f1', '2019-03', ['Ms. Diaz'])], () => 'Olive');
    expect(html).toContain('<b>Ana Diaz</b>');
    expect(html).toContain('also named Ms. Diaz');
    expect(html).toContain('Named in 1 fact of the chronology, dated March 2019.');
    expect(html).not.toContain('Old entry');
  });
});

// Two desktops (separate data folders, separate keys) sharing a project through the real server
// code, running in memory. Nothing here is mocked except the cloud drive and the model.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, ensureBootstrap, newOwnerInvite } from '../server/src/app.ts';
import { migrate } from '../server/src/db.ts';
import { memoryDb } from '../server/tests/helpers.ts';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import type { ModelProvider, ModelResponse } from '../src/main/models/types';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { parseInviteLink, SyncClient } from '../src/main/sync';
import { mayApplyReply } from '../src/main/threads';
import type { Connector } from '../src/main/connectors/types';
import { type AgentEvent, type ToolCall, type Turn, WORKSPACE_PROFILE_ID } from '../src/shared/types';
import { fakeDropbox, FakeDrive, scanPdf, tempDir } from './helpers';

const SERVER = 'https://review.example.test';

// Connected desktops hold a live stream open; close them so each test ends cleanly.
const open: { syncSignOut(): Promise<void> }[] = [];
afterEach(async () => {
  for (const api of open.splice(0)) await api.syncSignOut().catch(() => {});
});
const QUOTE = 'renews automatically for successive one-year terms';

/** Opens the contract, records one finding quoting it, then answers. */
function scriptedReviewer(): ModelProvider {
  return {
    async run(req): Promise<ModelResponse> {
      const last = req.turns[req.turns.length - 1] as Turn;
      const call = (name: string, input: unknown): ToolCall => ({ id: `call_${req.turns.length}`, name, input });
      const reply = (toolCalls: ToolCall[], text = ''): ModelResponse => ({
        text,
        toolCalls,
        stop: toolCalls.length ? 'tool_use' : 'end',
        servedModel: 'scripted-model',
      });
      if (last.role === 'user') return reply([call('list_sources', {})]);
      if (last.role !== 'tool') throw new Error('unexpected turn');
      const result = last.results[0];
      if (result.name === 'list_sources') {
        return reply([
          call('open_document', {
            source_id: (JSON.parse(result.content) as { source_id: string }[])[0].source_id,
            file_id: '/Case/contract.txt',
          }),
        ]);
      }
      if (result.name === 'open_document' && !result.isError) {
        const head = JSON.parse(result.content.split('\n')[0]) as { evidence_id: string };
        return reply([
          call('record_finding', {
            title: 'Auto-renewal clause',
            summary: 'The agreement renews yearly unless terminated.',
            severity: 'medium',
            citations: [{ evidence_id: head.evidence_id, page: 1, quote: QUOTE }],
          }),
        ]);
      }
      const answer = result.isError ? `Stopped: ${result.content}` : 'Recorded one finding.';
      // Written out in pieces, as a real model would.
      for (const piece of answer.match(/.{1,8}/g) ?? []) req.onText(piece);
      return reply([], answer);
    },
  };
}

async function world() {
  const db = await memoryDb();
  await migrate(db);
  const ownerToken = (await ensureBootstrap(db, {
    teamName: 'Review team',
    ownerName: 'Olive Owner',
    ownerEmail: null,
  }))!;
  const server = createApp({ db, verifyToken: null, sso: null, publicUrl: SERVER });
  /** The app's own folder in the cloud folder every desktop here reads: copies it derived, by file name. */
  const derivedFolder = new Map<string, Buffer>();
  /** What the server is allowed to do to replies on their way back. Used to play a dishonest server. */
  const wire: {
    tamper: ((path: string, body: string) => string) | null;
    refuse: ((path: string, method: string) => boolean) | null;
    lose: ((path: string, method: string) => boolean) | null;
  } = { tamper: null, refuse: null, lose: null };

  /**
   * `notices`: this desktop's server also offers the stream of change notices, fed by the test.
   * `real`: the server is reached as it is, with the notices it sends itself.
   */
  /** `at`: this desktop reaches the server as a hosted workspace kept at that path, such as "/acme". */
  /** `background`: lists show what the computer has and fetch behind, as the real app does. `slow`: each request to the server takes this long. */
  const desktop = (
    opts: {
      notices?: boolean;
      real?: boolean;
      at?: string;
      background?: boolean;
      slow?: number;
      /** Reads cloud folders with this instead of the fake drive (a Dropbox account, say). */
      connector?: Connector;
    } = {},
  ) => {
    const feed = { opened: 0, controller: null as ReadableStreamDefaultController<Uint8Array> | null };
    /** Send one notice down the open stream, as the hosted server would. */
    const notice = (event: string, data: unknown) =>
      feed.controller!.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    const paths: string[] = [];
    /** What was sent to the service to create a workspace. */
    const created: Record<string, unknown>[] = [];
    const notes: { title: string; body: string }[] = [];
    /** How many times the screen was told something new had been fetched. */
    const changes = { n: 0 };
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const secrets = new MemorySecretStore();
    const drive = new FakeDrive();
    drive.put('/Case/contract.txt', `This Agreement ${QUOTE}.\nEither party may terminate on 90 days notice.`);
    const events: AgentEvent[] = [];
    /** The folder the folder dialog answers with. */
    const picked = { folder: null as string | null };
    const fetchFn = (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (opts.slow) await new Promise((r) => setTimeout(r, opts.slow));
      // A hosted service keeps each workspace at a path and takes that path off before anything else.
      // Creating a workspace: the service makes it and registers the calling computer as its first owner.
      if (u.pathname === '/workspaces' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as {
          slug: string;
          accessCode?: string;
          signPub: string;
          dhPub: string;
          ownerName: string;
        };
        created.push(body);
        if (body.accessCode !== 'LETMEIN')
          return Response.json({ error: 'That access code is not one we gave out.' }, { status: 403 });
        const joined = (await (
          await server.request('/join', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              invite: ownerToken,
              name: body.ownerName,
              signPub: body.signPub,
              dhPub: body.dhPub,
            }),
          })
        ).json()) as object;
        opts.at = `/${body.slug}`;
        return Response.json({ ...joined, serverUrl: `${SERVER}/${body.slug}` }, { status: 201 });
      }
      if (opts.at && !u.pathname.startsWith(`${opts.at}/`))
        return Response.json({ error: 'There is no workspace at this address.' }, { status: 404 });
      const route = u.pathname.slice(opts.at?.length ?? 0);
      paths.push(route);
      // Unless a test asks for change notices, the server is one that does not offer them, and the app looks by itself.
      if (!opts.notices && !opts.real && route === '/info') {
        const { events: _none, ...info } = (await (await server.request('/info')).json()) as { events?: number };
        return Response.json(info);
      }
      if (!opts.notices && !opts.real && route === '/events')
        return Response.json({ error: 'Not found.' }, { status: 404 });
      if (opts.notices && route === '/info') {
        return Response.json({ ...((await (await server.request('/info')).json()) as object), events: 1 });
      }
      if (opts.notices && route === '/events') {
        feed.opened += 1;
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            feed.controller = c;
            c.enqueue(new TextEncoder().encode('event: ready\ndata: {}\n\n'));
          },
        });
        init?.signal?.addEventListener('abort', () => {
          try {
            feed.controller?.close();
          } catch {
            /* already closed */
          }
        });
        return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
      }
      // The server cannot be reached for this request.
      if (wire.refuse?.(route, (init?.method ?? 'GET').toUpperCase())) throw new TypeError('fetch failed');
      const res = await server.request(`${route}${u.search}`, init);
      // The server did it, but its answer never arrives.
      if (wire.lose?.(route, (init?.method ?? 'GET').toUpperCase())) throw new TypeError('fetch failed');
      if (!wire.tamper) return res;
      return new Response(wire.tamper(route, await res.text()), { status: res.status, headers: res.headers });
    }) as unknown as typeof fetch;
    const api = createApi({
      store,
      audit,
      secrets,
      evidence,
      sync: new SyncClient(store, secrets, fetchFn, SERVER),
      openUrl: async () => {},
      emit: (e) => events.push(e),
      chooseSavePath: async () => null,
      notify: (n) => notes.push(n),
      derivedStoreFor: () => ({
        save: async (_root, name, bytes) => {
          if (!derivedFolder.has(name)) derivedFolder.set(name, bytes);
        },
        saveNew: async (_root, name, bytes) => {
          if (derivedFolder.has(name)) throw new Error('taken');
          derivedFolder.set(name, bytes);
          return name;
        },
        fetch: async (_root, name) => derivedFolder.get(name) ?? null,
      }),
      changed: () => {
        changes.n += 1;
      },
      ...(opts.background ? { refresh: 'background' as const } : {}),
      connectorFor: () => opts.connector ?? drive,
      modelProviderFor: () => scriptedReviewer(),
      publicIp: async () => null,
      chooseFolder: async () => picked.folder,
    });
    store.db.connections.push({ id: 'conn_box', provider: 'box', label: 'me@example.test', addedBy: 'x', addedAt: '' });
    store.db.settings.modelProfiles[0] = {
      ...store.db.settings.modelProfiles[0],
      kind: 'openai-compatible',
      baseUrl: 'http://localhost:1/v1',
      name: 'Scripted',
      model: 'scripted-model',
    };
    const review = async (projectId: string, prompt: string) => {
      const chat = await api.createChat(projectId, store.db.settings.modelProfiles[0].id);
      const from = events.length;
      await api.sendMessage(chat.id, prompt);
      for (
        let i = 0;
        i < 400 && !events.slice(from).some((e) => e.chatId === chat.id && (e.type === 'done' || e.type === 'error'));
        i++
      )
        await new Promise((r) => setTimeout(r, 10));
      const failure = events.slice(from).find((e) => e.type === 'error');
      if (failure && failure.type === 'error') throw new Error(failure.message);
      return chat.id;
    };
    open.push(api);
    return { api, store, audit, evidence, review, events, notice, feed, paths, notes, created, changes, drive, picked };
  };
  return {
    db,
    desktop,
    link: (token: string, at = '') => `${SERVER}${at}/join#${token}`,
    ownerToken,
    wire,
    derivedFolder,
  };
}

describe('a team sharing a project through the server', () => {
  it('shares findings, evidence records, the audit log and conversations, and the server can read none of it', async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop();

    // The first owner joins with the link the server printed, and the local workspace is set aside.
    await olive.api.updateWorkspace({ name: 'My own workspace' });
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    let state = await olive.api.getState();
    expect(state.sync).toMatchObject({ signedIn: true, status: 'online', team: 'Review team', server: SERVER });
    expect(state.workspace.members.map((m) => [m.name, m.role])).toEqual([['Olive Owner', 'owner']]);

    // She creates a project, points it at a folder, and the reviewer records a finding.
    const project = await olive.api.createProject({ name: 'Acme vendor contracts', description: 'Renewal terms' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const chatId = await olive.review(project.id, 'Find renewal clauses.');
    expect((await olive.api.listFindings(project.id)).map((f) => f.title)).toEqual(['Auto-renewal clause']);

    // She invites Rev, who joins from another computer.
    const invite = await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' });
    await rev.api.syncJoin(invite, '');
    expect((await rev.api.getState()).projects).toEqual([]);

    // Rev's computer cannot be given the project key until Olive has confirmed its code.
    const revMember = (await olive.api.getState()).workspace.members.find((m) => m.name === 'Rev Reviewer')!;
    await expect(
      olive.api.updateProject(project.id, { memberIds: [state.workspace.currentMemberId, revMember.id] }),
    ).rejects.toThrow(/Verify Rev Reviewer's computer/);
    const revComputer = (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!;
    expect(revComputer).toMatchObject({ verified: false, thisComputer: false });
    expect(revComputer.code).toBe((await rev.api.getState()).sync.deviceCode);
    expect(revComputer.code).toMatch(/^\d{4} \d{4} \d{4}$/);
    await olive.api.setComputerVerified(revComputer.deviceId, true);
    await olive.api.updateProject(project.id, { memberIds: [state.workspace.currentMemberId, revMember.id] });

    // Rev now has the project: its name and folder, the finding, the evidence record, the log, the conversation.
    const revState = await rev.api.getState();
    expect(revState.projects).toMatchObject([
      {
        id: project.id,
        name: 'Acme vendor contracts',
        description: 'Renewal terms',
        keyState: 'unverified',
        keyFrom: 'Olive Owner',
        sources: [{ provider: 'box', root: { path: '/Case' }, connectionId: 'conn_box' }],
      },
    ]);
    const oliveComputer = (await rev.api.listComputers()).find((c) => !c.thisComputer)!;
    await rev.api.setComputerVerified(oliveComputer.deviceId, true);
    expect((await rev.api.getState()).projects[0].keyState).toBe('ok');

    const findings = await rev.api.listFindings(project.id);
    expect(findings).toMatchObject([
      { title: 'Auto-renewal clause', status: 'proposed', citations: [{ quote: QUOTE, fileName: 'contract.txt' }] },
    ]);
    const records = await rev.api.listEvidence(project.id);
    expect(records).toMatchObject([{ name: 'contract.txt', kept: false, opened: { lastBy: 'Olive Owner' } }]);
    expect(records[0].sentTo).toMatchObject([{ profile: 'Scripted', access: 'private' }]);
    const log = await rev.api.listAudit(project.id, 500);
    expect(log.map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'project.create',
        'source.add',
        'evidence.acquire',
        'evidence.access',
        'model.request',
        'finding.record',
      ]),
    );
    const oliveId = state.workspace.currentMemberId;
    // What the app read by itself for the cross-check is the app's, done for Olive; everything else is hers.
    const own = log.filter((e) => e.actor !== 'system');
    expect(new Set(own.map((e) => e.actor.replace(/^agent:/, '')))).toEqual(new Set([oliveId]));
    for (const e of log.filter((x) => x.actor === 'system')) expect(e.detail).toMatchObject({ userId: oliveId });
    expect((await rev.api.listChats(project.id)).map((c) => [c.id, c.title, c.createdBy])).toEqual([
      [chatId, 'Find renewal clauses', oliveId],
    ]);
    expect(
      (await rev.api.getChat(chatId)).turns.some(
        (t) => t.role === 'tool' && t.results.some((r) => r.content.includes(QUOTE)),
      ),
    ).toBe(true);
    await expect(rev.api.sendMessage(chatId, 'and?')).rejects.toThrow(/Only the person who started/);

    // Rev confirms the finding; Olive sees who did and when.
    await rev.api.setFindingStatus(findings[0].id, 'confirmed');
    const seen = (await olive.api.listFindings(project.id))[0];
    expect(seen).toMatchObject({ status: 'confirmed', reviewedBy: revMember.id });
    // Rev's own review acquires his own copy of the file: a second record of the same bytes, so no conflict.
    await rev.review(project.id, 'Check it again.');
    const both = await olive.api.listEvidence(project.id);
    expect(both.map((r) => [r.name, r.acquiredBy.replace(/^agent:/, ''), Boolean(r.hashConflict)]).sort()).toEqual(
      [
        ['contract.txt', oliveId, false],
        ['contract.txt', revMember.id, false],
      ].sort(),
    );
    expect(new Set(both.map((r) => r.sha256)).size).toBe(1);
    // Olive cross-checks the files (one already ran when she added the folder); Rev's computer shows the same results, marked as hers.
    const checked = await olive.api.crossCheckFiles(project.id);
    expect(checked).toMatchObject({ documents: 1, checkedBy: oliveId });
    expect(await rev.api.lastCrossCheck(project.id)).toEqual(checked);
    expect((await rev.api.listAudit(project.id, 1000)).some((e) => e.action === 'crosscheck.run')).toBe(true);
    expect((await olive.api.verifyAudit()).ok).toBe(true);
    expect((await rev.api.verifyAudit()).ok).toBe(true);

    // The server holds only ciphertext: nothing it stores contains a word of the project.
    const stored = JSON.stringify([
      (await w.db.query('SELECT * FROM entries', [])).rows,
      (await w.db.query('SELECT * FROM chats', [])).rows,
      (await w.db.query('SELECT * FROM projects', [])).rows,
      (await w.db.query('SELECT * FROM project_keys', [])).rows,
    ]);
    expect((await w.db.query<{ n: number }>('SELECT count(*)::int AS n FROM entries', [])).rows[0].n).toBeGreaterThan(
      15,
    );
    for (const secret of [
      'Acme',
      'contract.txt',
      'renews',
      'Auto-renewal',
      'Renewal terms',
      '/Case',
      'Find renewal',
      'scripted-model',
      'evidence.access',
    ]) {
      expect(stored).not.toContain(secret);
    }

    // Disconnecting brings the local workspace back untouched.
    await olive.api.syncSignOut();
    state = await olive.api.getState();
    expect(state.sync.signedIn).toBe(false);
    expect([state.workspace.name, state.projects.length]).toEqual(['My own workspace', 0]);

    // Joining again from the same computer brings the shared project back whole, from the copy of
    // its log kept here, and what it then publishes does not disturb anyone else's view.
    await olive.api.syncJoin(w.link((await newOwnerInvite(w.db))!), '');
    state = await olive.api.getState();
    expect(state.projects).toMatchObject([
      {
        name: 'Acme vendor contracts',
        description: 'Renewal terms',
        keyState: 'ok',
        sources: [{ root: { path: '/Case' } }],
      },
    ]);
    await olive.api.updateProject(project.id, { description: 'Renewal and termination terms' });
    expect((await rev.api.getState()).projects).toMatchObject([
      {
        name: 'Acme vendor contracts',
        description: 'Renewal and termination terms',
        sources: [{ root: { path: '/Case' } }],
      },
    ]);

    // Olive deletes it for everyone. Rev's computer drops it, and everything it kept for it, at its next look.
    await olive.api.deleteProject(project.id);
    expect((await rev.api.getState()).projects).toEqual([]);
    expect(
      [rev.store.db.findings, rev.store.db.chats, rev.store.db.evidence, rev.store.db.outbox].map(
        (rows) => rows.filter((r) => r.projectId === project.id).length,
      ),
    ).toEqual([0, 0, 0, 0]);
    expect(rev.store.db.replica[project.id]).toBeUndefined();
    expect((await olive.api.getState()).projects).toEqual([]);
  }, 60_000);

  it('refuses a log the server has altered, and a key from a computer the team does not know', async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop();
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const project = await olive.api.createProject({ name: 'Acme', description: '' });
    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev', email: '', role: 'reviewer' }), '');
    const me = (await olive.api.getState()).workspace;
    const revMember = me.members.find((m) => m.name === 'Rev')!;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [me.currentMemberId, revMember.id] });
    await olive.api.updateProject(project.id, { description: 'second entry' });

    // The server swaps two entries on their way to Rev.
    w.wire.tamper = (p, body) => {
      if (!p.endsWith('/entries')) return body;
      const data = JSON.parse(body) as { entries: unknown[] };
      if (data.entries.length >= 2) [data.entries[0], data.entries[1]] = [data.entries[1], data.entries[0]];
      return JSON.stringify(data);
    };
    let state = await rev.api.getState();
    expect(state.sync.status).toBe('error');
    expect(state.sync.message).toMatch(/does not check out/);
    expect(state.projects[0].name).toBe('Shared project'); // nothing from the bad log was applied

    // Honest again: Rev catches up.
    w.wire.tamper = null;
    state = await rev.api.getState();
    expect(state.sync.status).toBe('online');
    expect(state.projects[0]).toMatchObject({ name: 'Acme', description: 'second entry' });

    // The server alters one entry's ciphertext and recomputes nothing: decryption and the chain both fail.
    await olive.api.updateProject(project.id, { description: 'third entry' });
    w.wire.tamper = (p, body) =>
      p.endsWith('/entries')
        ? body.replace(/"ciphertext":"(.)/, (_m, c: string) => `"ciphertext":"${c === 'A' ? 'B' : 'A'}`)
        : body;
    expect((await rev.api.getState()).sync.status).toBe('error');
    w.wire.tamper = null;

    // A viewer's computer can publish, but what it publishes changes nothing the team sees.
    const vera = w.desktop();
    await vera.api.syncJoin(await olive.api.inviteMember({ name: 'Vera', email: '', role: 'viewer' }), '');
    await expect(vera.api.createProject({ name: 'Mine', description: '' })).rejects.toThrow(/owner or reviewer/);
  }, 60_000);

  it('shows a teammate who is online the typing, the question and the answer as it is written, through the server but unreadable to it', async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop();
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const project = await olive.api.createProject({ name: 'Acme', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev', email: '', role: 'reviewer' }), '');
    const team = (await olive.api.getState()).workspace;
    const revMember = team.members.find((m) => m.name === 'Rev')!;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [team.currentMemberId, revMember.id] });
    // Opening the app (fetching state) is what puts Rev online for the project.
    await rev.api.getState();
    await new Promise((r) => setTimeout(r, 100));

    // What the server passes along, captured as it goes by.
    const relayed: string[] = [];
    w.wire.tamper = (p, body) => {
      if (p.endsWith('/live')) relayed.push(body);
      return body;
    };

    const chat = await olive.api.createChat(project.id, olive.store.db.settings.modelProfiles[0].id);
    await olive.api.notifyTyping(project.id, chat.id);
    const until = async (done: () => boolean) => {
      for (let i = 0; i < 300 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
    };
    await until(() => rev.events.some((e) => e.type === 'typing'));
    expect(rev.events.filter((e) => e.type === 'typing')).toEqual([
      { chatId: chat.id, type: 'typing', by: team.currentMemberId },
    ]);

    await olive.api.sendMessage(chat.id, 'Find renewal clauses.');
    await until(() => rev.events.some((e) => e.type === 'done'));
    const seen = rev.events.slice(rev.events.findIndex((e) => e.type === 'remote_start'));
    expect(seen[0]).toEqual({
      chatId: chat.id,
      type: 'remote_start',
      by: team.currentMemberId,
      text: 'Find renewal clauses.',
    });
    expect(
      seen.filter((e) => e.type === 'tool_start').map((e) => (e.type === 'tool_start' ? e.call.name : '')),
    ).toEqual(['list_sources', 'open_document', 'record_finding']);
    expect(
      seen
        .filter((e) => e.type === 'text')
        .map((e) => (e.type === 'text' ? e.delta : ''))
        .join(''),
    ).toBe('Recorded one finding.');
    expect(seen.some((e) => e.type === 'turn_saved')).toBe(true);
    expect(seen[seen.length - 1]).toEqual({ chatId: chat.id, type: 'done' });
    // By the time Rev is told the review is done, the saved conversation is there to fetch.
    const saved = await rev.api.getChat(chat.id);
    expect(saved.turns[saved.turns.length - 1]).toMatchObject({ role: 'assistant', text: 'Recorded one finding.' });
    // Olive's own screen got only her own events, not an echo.
    expect(olive.events.some((e) => e.type === 'remote_start' || e.type === 'typing')).toBe(false);

    // The server relayed it all without being able to read a word.
    const wire = relayed.join('\n');
    expect(relayed.length).toBeGreaterThan(5);
    for (const secret of ['Find renewal', 'Recorded', 'open_document', 'contract.txt', 'typing'])
      expect(wire).not.toContain(secret);

    // A message from someone outside the project never arrives, and a viewer of nothing hears nothing.
    const vera = w.desktop();
    await vera.api.syncJoin(await olive.api.inviteMember({ name: 'Vera', email: '', role: 'reviewer' }), '');
    await vera.api.getState();
    await olive.api.notifyTyping(project.id, chat.id);
    await new Promise((r) => setTimeout(r, 150));
    expect(vera.events).toEqual([]);
  }, 60_000);

  it("fetches and words a teammate's change as soon as the server sends a notice, and takes nothing from the notice itself", async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop({ notices: true });
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    };

    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const me = (await olive.api.getState()).workspace.currentMemberId;
    const project = await olive.api.createProject({ name: 'Acme vendor contracts', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    await olive.review(project.id, 'Find renewal clauses.');
    const [finding] = await olive.api.listFindings(project.id);

    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' }), '');
    await until(() => rev.feed.opened === 1);
    // A server without the stream is never asked for it.
    expect(olive.paths).not.toContain('/events');

    const revMember = (await olive.api.getState()).workspace.members.find((m) => m.name === 'Rev Reviewer')!;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [me, revMember.id] });

    // "You were added": the notice names only an id; the project's name comes from its decrypted log.
    rev.notice('project.added', { projectId: project.id });
    await until(() => rev.notes.length === 1);
    expect(rev.notes).toEqual([{ title: 'You were added to a project', body: 'Acme vendor contracts' }]);
    expect(await rev.api.listFindings(project.id)).toMatchObject([
      { title: 'Auto-renewal clause', status: 'proposed' },
    ]);

    // Olive confirms the finding. Rev's computer is told the log moved, fetches it and words the news itself.
    await olive.api.setFindingStatus(finding.id, 'confirmed');
    await olive.api.getState();
    const before = rev.paths.length;
    rev.notice('project.head', { projectId: project.id, headSeq: 1 }); // behind what this computer has: nothing to fetch
    rev.notice('something.new', { projectId: project.id }); // a later server's event: ignored
    rev.notice('project.head', { projectId: project.id, headSeq: 9999, name: 'never trusted' });
    await until(() => rev.notes.length === 2);
    expect(rev.notes[1]).toEqual({
      title: 'Acme vendor contracts',
      body: 'Olive Owner confirmed a finding: Auto-renewal clause',
    });
    expect(rev.paths.slice(before)).toEqual([`/projects/${project.id}/entries`]);
    expect(await rev.api.listFindings(project.id)).toMatchObject([{ status: 'confirmed' }]);

    // Olive mentions Rev in a highlight's comment; Rev hears of it, once, even when its color changes after.
    const [doc] = await olive.api.listEvidence(project.id);
    const asked = await olive.api.saveAnnotation(project.id, {
      evidenceId: doc.id,
      page: 1,
      quote: QUOTE,
      color: 'yellow',
      comment: `Can you check this, @[Rev Reviewer](${revMember.id})?`,
    });
    await olive.api.saveAnnotation(project.id, { ...asked, color: 'pink' });
    await olive.api.getState();
    rev.notice('project.head', { projectId: project.id, headSeq: 9999 });
    await until(() => rev.notes.length === 3);
    expect(rev.notes[2]).toEqual({
      title: 'Acme vendor contracts',
      body: 'Olive Owner mentioned you in a comment: Can you check this, Rev Reviewer?',
    });

    // A reply on Rev's own highlight is news to Rev; Rev's own reply is not.
    const mine = await rev.api.saveAnnotation(project.id, {
      evidenceId: doc.id,
      page: 1,
      quote: 'terminate on 90 days notice',
      color: 'blue',
      comment: 'Notice period',
    });
    await rev.api.replyToThread(project.id, { kind: 'annotation', id: asked.id }, 'Checked: it is 90 days.');
    await olive.api.getState();
    await olive.api.replyToThread(project.id, { kind: 'annotation', id: mine.id }, 'Agreed, thanks.');
    rev.notice('project.head', { projectId: project.id, headSeq: 99999 });
    await until(() => rev.notes.length === 4);
    expect(rev.notes.slice(3)).toEqual([
      { title: 'Acme vendor contracts', body: 'Olive Owner replied on your highlight: Agreed, thanks.' },
    ]);

    // Every reconnect starts with a catch-up, which tells the person nothing by itself.
    await rev.api.syncSignOut();
    expect(rev.notes).toHaveLength(4);
  }, 60_000);
  it('hears from the server itself, on one stream, what teammates did: added to a project, a finding confirmed, someone typing', async () => {
    const w = await world();
    const olive = w.desktop({ real: true });
    const rev = w.desktop({ real: true });
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    };

    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const me = (await olive.api.getState()).workspace.currentMemberId;
    const project = await olive.api.createProject({ name: 'Acme vendor contracts', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const chatId = await olive.review(project.id, 'Find renewal clauses.');
    const [finding] = await olive.api.listFindings(project.id);

    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' }), '');
    await until(() => rev.paths.includes('/events'));
    // The notices are arriving, and the screens are told so they need not keep asking.
    await until(() => rev.store.db.projects.length === 0 && rev.paths.filter((p) => p === '/events').length === 1);
    expect((await rev.api.getState()).sync.notices).toBe(true);

    // Olive verifies Rev's computer and adds Rev to the project. Nobody tells Rev's computer but the server.
    const revMember = (await olive.api.getState()).workspace.members.find((m) => m.name === 'Rev Reviewer')!;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [me, revMember.id] });
    await until(() => rev.notes.length === 1);
    expect(rev.notes).toEqual([{ title: 'You were added to a project', body: 'Acme vendor contracts' }]);
    expect(rev.store.db.findings).toMatchObject([{ title: 'Auto-renewal clause', status: 'proposed' }]);

    // Olive confirms the finding: Rev's computer hears the log moved, fetches it and words the news.
    await olive.api.setFindingStatus(finding.id, 'confirmed');
    await until(() => rev.notes.length === 2);
    expect(rev.notes[1]).toEqual({
      title: 'Acme vendor contracts',
      body: 'Olive Owner confirmed a finding: Auto-renewal clause',
    });
    expect(rev.store.db.findings).toMatchObject([{ status: 'confirmed' }]);

    // Typing comes down the same stream: no stream of the project's own was ever opened.
    await olive.api.notifyTyping(project.id, chatId);
    await until(() => rev.events.some((e) => e.type === 'typing'));
    expect(rev.events.filter((e) => e.type === 'typing')).toEqual([{ chatId, type: 'typing', by: me }]);
    // Rev's computer sent no live message of its own, so anything of a project's live address in what it asked for would be a stream.
    expect(rev.paths.some((p) => p.endsWith('/live'))).toBe(false);
    expect([olive, rev].map((pc) => pc.paths.filter((p) => p === '/events').length)).toEqual([1, 1]);
  }, 60_000);
});

describe('the chronology in a shared project', () => {
  it("reaches a teammate with its checked quote, and the teammate's change and the owner's decision come back", async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop();
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const project = await olive.api.createProject({ name: 'Acme vendor contracts', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    await olive.review(project.id, 'Find renewal clauses.');
    const [contract] = await olive.api.listEvidence(project.id);
    const fact = await olive.api.addFact(project.id, {
      date: '2026-01',
      statement: 'The agreement renews for another year.',
      people: ['Acme Corp'],
      issues: ['Renewal'],
      citations: [{ evidenceId: contract.id, page: 1, quote: QUOTE }],
    });

    const invite = await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' });
    await rev.api.syncJoin(invite, '');
    const state = await olive.api.getState();
    const oliveId = state.workspace.currentMemberId;
    const revMember = state.workspace.members.find((m) => m.name === 'Rev Reviewer')!;
    const revComputer = (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!;
    await olive.api.setComputerVerified(revComputer.deviceId, true);
    await olive.api.updateProject(project.id, { memberIds: [oliveId, revMember.id] });
    const oliveComputer = (await rev.api.listComputers()).find((c) => !c.thisComputer)!;
    await rev.api.setComputerVerified(oliveComputer.deviceId, true);

    expect(await rev.api.listFacts(project.id)).toMatchObject([
      { id: fact.id, status: 'confirmed', author: oliveId, citations: [{ quote: QUOTE, fileName: 'contract.txt' }] },
    ]);
    // Rev puts a day on it: it goes back to proposed on both computers, marked as his change.
    await rev.api.editFact(fact.id, { date: '2026-01-15' });
    expect(await olive.api.listFacts(project.id)).toMatchObject([
      { id: fact.id, date: '2026-01-15', status: 'proposed', edited: { by: revMember.id } },
    ]);
    await olive.api.setFactStatus(fact.id, 'confirmed');
    expect((await rev.api.listFacts(project.id))[0]).toMatchObject({ status: 'confirmed', reviewedBy: oliveId });
    expect((await rev.api.listAudit(project.id, 500)).map((e) => e.action)).toEqual(
      expect.arrayContaining(['fact.record', 'fact.edit', 'fact.review']),
    );

    // Who's who travels the same way, and a name Rev merges in is on Olive's computer too.
    const acme = await olive.api.addPerson(project.id, {
      name: 'Acme Corp',
      kind: 'organization',
      aliases: [],
      citations: [],
    });
    expect((await rev.api.listPeople(project.id)).map((p) => p.name)).toEqual(['Acme Corp']);
    await rev.api.editPerson(acme.id, { aliases: ['Acme'] });
    expect(await olive.api.listPeople(project.id)).toMatchObject([
      { id: acme.id, aliases: ['Acme'], status: 'proposed', edited: { by: revMember.id } },
    ]);
  }, 60_000);
});

describe('review tables in a shared project', () => {
  it('reach a teammate with their answers, and a question taken out takes its answers with it on both computers', async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop();
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const project = await olive.api.createProject({ name: 'Acme', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev', email: '', role: 'reviewer' }), '');
    const me = (await olive.api.getState()).workspace;
    const revId = me.members.find((m) => m.name === 'Rev')!.id;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revId)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [me.currentMemberId, revId] });
    await rev.api.setComputerVerified((await rev.api.listComputers()).find((c) => !c.thisComputer)!.deviceId, true);

    const source = (await olive.api.getState()).projects[0].sources[0];
    const docId = await olive.api.openSourceFile(project.id, source.id, '/Case/contract.txt');
    const table = await olive.api.createReviewTable(project.id, {
      name: 'Contracts',
      columns: [
        { label: 'Renews', question: 'Does the agreement renew by itself?', kind: 'yes-no' },
        { label: 'Notice', question: 'How much notice ends it?', kind: 'text' },
      ],
      rows: [`${source.id}:/Case/contract.txt`],
    });
    expect(docId).toBeTruthy();
    const [renews, notice] = table.columns;
    const cell = await olive.api.answerCell(table.id, renews.id, table.rows[0].key, {
      answer: 'yes',
      citations: [{ page: 1, quote: QUOTE }],
    });
    await rev.api.getState();
    expect(await rev.api.listReviewTables(project.id)).toMatchObject([{ id: table.id, name: 'Contracts' }]);
    expect(await rev.api.listReviewCells(table.id)).toMatchObject([
      { id: cell.id, answer: 'Yes', status: 'confirmed', citations: [{ quote: QUOTE }] },
    ]);
    // Rev rejects it; Olive sees the decision.
    await rev.api.setCellsStatus(table.id, [cell.id], 'rejected');
    expect(await olive.api.listReviewCells(table.id)).toMatchObject([
      { id: cell.id, status: 'rejected', reviewedBy: revId },
    ]);
    // Olive takes the question out: its answer goes on Rev's computer too.
    await olive.api.editReviewTable(table.id, { columns: [notice] });
    expect((await rev.api.listReviewTables(project.id))[0].columns.map((c) => c.label)).toEqual(['Notice']);
    expect(await rev.api.listReviewCells(table.id)).toEqual([]);
    await olive.api.deleteReviewTable(table.id);
    expect(await rev.api.listReviewTables(project.id)).toEqual([]);
  }, 60_000);
});

describe('threads under highlights in a shared project', () => {
  it('keeps both replies written at once on two computers, and an edit made before a resolve was seen does not reopen it', async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop();
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const project = await olive.api.createProject({ name: 'Acme', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev', email: '', role: 'reviewer' }), '');
    const me = (await olive.api.getState()).workspace;
    const revId = me.members.find((m) => m.name === 'Rev')!.id;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revId)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [me.currentMemberId, revId] });
    await rev.api.setComputerVerified((await rev.api.listComputers()).find((c) => !c.thisComputer)!.deviceId, true);

    const source = (await olive.api.getState()).projects[0].sources[0];
    const docId = await olive.api.openSourceFile(project.id, source.id, '/Case/contract.txt');
    const mark = await olive.api.saveAnnotation(project.id, {
      evidenceId: docId,
      page: 1,
      quote: QUOTE,
      color: 'yellow',
      comment: 'Which notice applies?',
    });
    await rev.api.getState();
    const on = { kind: 'annotation' as const, id: mark.id };
    expect((await rev.api.viewDocument(project.id, docId)).annotations.map((a) => a.id)).toEqual([mark.id]);

    // The server takes nothing for a while: each writes on their own computer without seeing the other.
    w.wire.refuse = (route, method) => method === 'POST' && route.endsWith('/entries');
    await olive.api.replyToThread(project.id, on, 'The 90 days in clause 4.');
    await rev.api.replyToThread(project.id, on, 'Clause 4, and the side letter.');
    await rev.api.resolveThread(project.id, on, true);
    await olive.api.saveAnnotation(project.id, { ...mark, color: 'pink' });
    w.wire.refuse = null;
    await rev.api.getState();
    await olive.api.getState();
    await rev.api.getState();

    for (const desk of [olive, rev]) {
      const view = await desk.api.viewDocument(project.id, docId);
      expect(view.replies.map((r) => r.body).sort()).toEqual([
        'Clause 4, and the side letter.',
        'The 90 days in clause 4.',
      ]);
      expect(view.annotations[0]).toMatchObject({ color: 'pink', resolved: { by: revId } });
    }

    // A reply arriving from one member's computer cannot stand in for another member's.
    const revReply = rev.store.db.threadReplies.find((r) => r.by === revId)!;
    expect(mayApplyReply(olive.store, project.id, { ...revReply, body: 'forged' }, me.currentMemberId)).toBe(false);
    expect(mayApplyReply(olive.store, project.id, { ...revReply, body: 'edited' }, revId)).toBe(true);
  }, 60_000);
});

describe('a table dismissed in a shared project', () => {
  it('reaches a teammate, who reads that page as lines without reading the document again, and so does showing it again', async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop();
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const project = await olive.api.createProject({ name: 'Acme', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev', email: '', role: 'reviewer' }), '');
    const me = (await olive.api.getState()).workspace;
    const revId = me.members.find((m) => m.name === 'Rev')!.id;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revId)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [me.currentMemberId, revId] });
    await rev.api.setComputerVerified((await rev.api.listComputers()).find((c) => !c.thisComputer)!.deviceId, true);

    // Both computers read the same scan the same way: a table of three rows under a line of words.
    const cell = (text: string, x: number, y: number) => ({
      text,
      x0: x,
      y0: y,
      x1: x + text.length * 0.01,
      y1: y + 0.02,
    });
    const lines = [
      [cell('Summary', 0.1, 0.1), cell('of', 0.19, 0.1), cell('results', 0.23, 0.1)],
      ...[
        ['Year', 'Seen', 'Rate'],
        ['2023', '4', '9'],
        ['2024', '5', '7'],
        ['2025', '6', '8'],
      ].map((r, i) => r.map((t, c) => cell(t, 0.1 + c * 0.3, 0.2 + i * 0.04))),
    ];
    const pdf = await scanPdf([{}]);
    for (const desk of [olive, rev]) {
      desk.drive.put('/Case/volume.pdf', pdf);
      desk.evidence.ocr = async () => ({
        text: lines.map((l) => l.map((x) => x.text).join(' ')).join('\n'),
        confidence: 90,
        lines,
      });
    }
    const source = (await olive.api.getState()).projects[0].sources[0];
    const docId = await olive.api.openSourceFile(project.id, source.id, '/Case/volume.pdf');
    await olive.api.documentHints(project.id, docId);
    await olive.evidence.text(olive.store.db.evidence.find((e) => e.id === docId)!);
    expect(await olive.api.pageTables(project.id, docId, 1)).toHaveLength(1);

    await olive.api.dismissTable(project.id, docId, 1, 0);
    await rev.api.getState();
    expect(rev.store.db.tableDismissals).toMatchObject([{ evidenceId: docId, page: 1, by: me.currentMemberId }]);
    const theirs = rev.store.db.evidence.find((e) => e.id === docId)!;
    let revRead = 0;
    const revOcr = rev.evidence.ocr!;
    rev.evidence.ocr = (...a) => (revRead++, revOcr(...a));
    // The scan as the teammate has it, from the text version and the word positions saved beside it in the folder,
    // with the decision applied: lines, and no table to copy. Text recognition does not run on their computer.
    expect((await rev.evidence.text(theirs)).pages[0]).toContain('Year Seen Rate\n2023 4 9');
    expect(revRead).toBe(0);
    expect(rev.evidence.keptWords(theirs, 1)?.flat()[0].text).toBe('Summary');
    expect(await rev.api.pageTables(project.id, docId, 1)).toEqual([]);
    expect(await rev.api.dismissedTables(project.id, docId, 1)).toMatchObject([{ rows: 4, columns: 3, applied: true }]);

    // Taken back by the teammate, it is a table again on both computers.
    const [gone] = await rev.api.dismissedTables(project.id, docId, 1);
    await rev.api.restoreTable(project.id, docId, gone.id);
    await olive.api.getState();
    expect(olive.store.db.tableDismissals).toEqual([]);
    expect(await olive.api.pageTables(project.id, docId, 1)).toHaveLength(1);
    expect((await olive.evidence.text(olive.store.db.evidence.find((e) => e.id === docId)!)).pages[0]).toContain(
      '| Year |',
    );
  }, 60_000);
});

describe('a workspace on a hosted service, kept at a path', () => {
  it("is joined with its invite link and used exactly like a server of one's own", async () => {
    const w = await world();
    const olive = w.desktop({ at: '/acme' });
    const rev = w.desktop({ at: '/acme' });
    await olive.api.syncJoin(w.link(w.ownerToken, '/acme'), '');
    const state = await olive.api.getState();
    // The whole address is the server; every request is signed over the route after it, which is what the server checks.
    expect(state.sync).toMatchObject({
      signedIn: true,
      status: 'online',
      team: 'Review team',
      server: `${SERVER}/acme`,
    });
    expect(olive.paths).toEqual(expect.arrayContaining(['/info', '/join', '/sync']));

    const project = await olive.api.createProject({ name: 'Acme vendor contracts', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    await olive.review(project.id, 'Find renewal clauses.');
    const invite = await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' });
    await rev.api.syncJoin(invite.replace(`${SERVER}/join`, `${SERVER}/acme/join`), '');
    const revMember = (await olive.api.getState()).workspace.members.find((m) => m.name === 'Rev Reviewer')!;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [state.workspace.currentMemberId, revMember.id] });
    expect((await rev.api.getState()).projects).toMatchObject([{ id: project.id, name: 'Acme vendor contracts' }]);
    expect(await rev.api.listFindings(project.id)).toMatchObject([{ title: 'Auto-renewal clause' }]);

    // The service's own address, or another workspace's, is not this workspace.
    const lost = w.desktop({ at: '/acme' });
    await expect(lost.api.syncJoin(w.link('x'.repeat(43)), '')).rejects.toThrow(/no workspace at this address/);
    // It offers no single sign-on, and says what to do instead.
    await expect(lost.api.syncJoinSso(`${SERVER}/acme/`)).rejects.toThrow(/does not offer single sign-on/);
  }, 60_000);
});

describe('creating a workspace on the hosted service from the app', () => {
  it("sends only what was typed and this computer's public keys, and leaves it joined as the owner", async () => {
    const w = await world();
    const olive = w.desktop();
    await olive.api.updateWorkspace({ name: 'My own workspace' });
    const input = {
      slug: 'acme-review',
      teamName: 'Acme review',
      ownerName: 'Olive Owner',
      ownerEmail: '',
      accessCode: 'LETMEIN',
    };
    // Nothing goes out for an address the service would refuse anyway, or without a name.
    await expect(olive.api.syncCreateCloud({ ...input, slug: 'A b' })).rejects.toThrow(
      /lowercase letters, digits and single hyphens/,
    );
    await expect(olive.api.syncCreateCloud({ ...input, teamName: ' ' })).rejects.toThrow(/Give the workspace a name/);
    expect(olive.paths).toEqual([]);
    // The service's refusal is shown as it wrote it, and nothing here changes.
    await expect(olive.api.syncCreateCloud({ ...input, accessCode: 'nope' })).rejects.toThrow(
      'That access code is not one we gave out.',
    );
    expect((await olive.api.getState()).sync.signedIn).toBe(false);

    await olive.api.syncCreateCloud(input);
    expect(Object.keys(olive.created.at(-1)!).sort()).toEqual([
      'accessCode',
      'dhPub',
      'ownerName',
      'signPub',
      'slug',
      'teamName',
    ]);
    const state = await olive.api.getState();
    expect(state.sync).toMatchObject({ signedIn: true, status: 'online', server: `${SERVER}/acme-review` });
    expect(state.workspace.members.map((m) => [m.name, m.role])).toEqual([['Olive Owner', 'owner']]);
    // From here it is an ordinary workspace: she can invite, and her own workspace is still set aside.
    expect(await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' })).toMatch(/\/join#/);
    await olive.api.syncSignOut();
    expect((await olive.api.getState()).workspace.name).toBe('My own workspace');
  }, 60_000);
});

describe('a server that is slow to answer', () => {
  it('does not hold up the screen: what is on this computer shows at once, and what teammates did arrives behind it', async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop({ background: true, slow: 40 });
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const me = (await olive.api.getState()).workspace.currentMemberId;
    const project = await olive.api.createProject({ name: 'Acme vendor contracts', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' }), '');
    const revMember = (await olive.api.getState()).workspace.members.find((m) => m.name === 'Rev Reviewer')!;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [me, revMember.id] });
    // Joining is something Rev did, so the first screen after it waits for the server once.
    await rev.api.getState();
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    };
    await until(() => rev.store.db.projects.length === 1);
    await new Promise((r) => setTimeout(r, 300));

    // Olive's assistant records a finding. Rev opens Findings: the list answers without touching the network...
    await olive.review(project.id, 'Find renewal clauses.');
    await olive.api.getState();
    await new Promise((r) => setTimeout(r, 4100));
    const [requests, told] = [rev.paths.length, rev.changes.n];
    expect(await rev.api.listFindings(project.id)).toEqual([]);
    // (Each request to the server takes 40 ms here, so none can have come back yet.)
    expect(rev.store.db.findings).toEqual([]);
    // ...and the finding arrives behind it, with a word to the screen to show it.
    await until(() => rev.changes.n > told);
    expect(rev.paths.length).toBeGreaterThan(requests);
    expect(await rev.api.listFindings(project.id)).toMatchObject([{ title: 'Auto-renewal clause' }]);
    // Opening more screens straight after does not go back to the server.
    const after = rev.paths.length;
    await rev.api.getState();
    await rev.api.listEvidence(project.id);
    expect(rev.paths.length).toBe(after);
    // What Rev does himself is different: the next screen waits, so he sees its result.
    const [finding] = await rev.api.listFindings(project.id);
    await rev.api.setFindingStatus(finding.id, 'confirmed');
    await rev.api.getState();
    expect(rev.paths.length).toBeGreaterThan(after);
  }, 60_000);
});

describe('what is already on this computer', () => {
  it("is not fetched again: a log that has not moved is not asked for, and a teammate's session is fetched only when it has changed", async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop();
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const me = (await olive.api.getState()).workspace.currentMemberId;
    const project = await olive.api.createProject({ name: 'Acme vendor contracts', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const chatId = await olive.review(project.id, 'Find renewal clauses.');
    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' }), '');
    const revMember = (await olive.api.getState()).workspace.members.find((m) => m.name === 'Rev Reviewer')!;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [me, revMember.id] });
    await olive.api.getState();
    const asked = (d: typeof rev, route: string) => d.paths.filter((x) => x === route).length;
    const entries = `/projects/${project.id}/entries`;

    // The first refresh brings the whole log; the next ones find nothing new and do not ask for it.
    await rev.api.getState();
    expect(await rev.api.listFindings(project.id)).toHaveLength(1);
    const fetched = asked(rev, entries);
    await rev.api.getState();
    await rev.api.listEvidence(project.id);
    expect(asked(rev, entries)).toBe(fetched);
    // Members and projects come in one answer, and are not asked for separately.
    expect(asked(rev, '/sync')).toBeGreaterThan(2);
    expect(asked(rev, '/members') + asked(rev, '/projects')).toBe(0);

    // Olive's session is fetched once, then read from this computer.
    await new Promise((r) => setTimeout(r, 300));
    expect((await rev.api.listChats(project.id)).map((c) => c.id)).toEqual([chatId]);
    const first = await rev.api.getChat(chatId);
    await rev.api.getChat(chatId);
    await rev.api.listChats(project.id);
    await rev.api.getChat(chatId);
    expect(asked(rev, `/chats/${chatId}`)).toBe(1);

    // She adds to it, and to the log: both are fetched again, and only then.
    const from = olive.events.length;
    await olive.api.sendMessage(chatId, 'Anything else?');
    for (let i = 0; i < 400 && !olive.events.slice(from).some((e) => e.type === 'done' || e.type === 'error'); i++)
      await new Promise((r) => setTimeout(r, 10));
    await olive.api.getState();
    await new Promise((r) => setTimeout(r, 300));
    await rev.api.getState();
    expect(asked(rev, entries)).toBeGreaterThan(fetched);
    await rev.api.listChats(project.id);
    const second = await rev.api.getChat(chatId);
    expect(second.turns.length).toBeGreaterThan(first.turns.length);
    expect(asked(rev, `/chats/${chatId}`)).toBe(2);
  }, 60_000);
});

describe('a document the app derived on one computer', () => {
  it("is saved beside the originals, where a teammate's computer finds it and checks it; the server is given none of it", async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop();
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const me = (await olive.api.getState()).workspace.currentMemberId;
    const project = await olive.api.createProject({ name: 'Acme vendor contracts', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    await olive.review(project.id, 'Find renewal clauses.');
    const [original] = await olive.api.listEvidence(project.id);
    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' }), '');
    const revMember = (await olive.api.getState()).workspace.members.find((m) => m.name === 'Rev Reviewer')!;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [me, revMember.id] });

    // Olive captures a frame and writes on it. (A frozen PDF and a transcript are saved the same way.)
    const picture = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.from('A STILL PICTURE NOBODY ELSE CAN MAKE AGAIN'),
    ]);
    const grab = await olive.api.captureFrame(project.id, {
      evidenceId: original.id,
      atSeconds: 12.5,
      jpeg: picture.toString('base64'),
    });
    await olive.api.saveFrameGrab(project.id, {
      id: grab.id,
      comment: 'The signature page, held up to the camera.',
      notes: [{ id: '', x: 0.5, y: 0.5, text: 'Signature' }],
    });
    await olive.api.getState();
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    };
    await until(() => w.derivedFolder.size === 1);

    // It is in the app's folder beside the originals, named after its record, and the log says it was put there.
    const frame = olive.store.db.evidence.find((e) => e.id === grab.frameEvidenceId)!;
    expect([...w.derivedFolder.keys()]).toEqual([`${frame.id} ${frame.name}`]);
    expect(w.derivedFolder.get(`${frame.id} ${frame.name}`)).toEqual(picture);
    expect(
      olive.audit
        .readAll()
        .filter((e) => e.action === 'evidence.save_derived')
        .map((e) => e.detail),
    ).toMatchObject([{ evidenceId: frame.id, folder: '_CiteSeal', sha256: frame.sha256 }]);
    // The server was sent nothing but the encrypted log and conversations, as always.
    expect([...olive.paths, ...rev.paths].some((route) => /blob|file|document/i.test(route))).toBe(false);

    // Rev sees the capture with what was written, and opens the very same picture.
    await rev.api.getState();
    const seen = (await rev.api.viewDocument(project.id, original.id)).grabs;
    expect(seen).toMatchObject([
      {
        id: grab.id,
        atSeconds: 12.5,
        comment: 'The signature page, held up to the camera.',
        notes: [{ text: 'Signature' }],
      },
    ]);
    expect(await rev.api.frameImage(project.id, grab.id)).toBe(`data:image/jpeg;base64,${picture.toString('base64')}`);

    // A copy in the folder that is not what its record says (someone edited it there) is refused, not shown.
    const other = await olive.api.captureFrame(project.id, {
      evidenceId: original.id,
      atSeconds: 40,
      jpeg: Buffer.concat([picture, Buffer.from(' AT ANOTHER MOMENT')]).toString('base64'),
    });
    await olive.api.getState();
    await until(() => w.derivedFolder.size === 2);
    const second = olive.store.db.evidence.find((e) => e.id === other.frameEvidenceId)!;
    w.derivedFolder.set(
      `${second.id} ${second.name}`,
      Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from('something else')]),
    );
    await rev.api.getState();
    await expect(rev.api.frameImage(project.id, other.id)).rejects.toThrow(/does not match its recorded SHA-256/);
  }, 60_000);
});

describe('the list of sessions', () => {
  it("says which of this computer's sessions the assistant is working in, so a reopened screen can show it", async () => {
    const w = await world();
    const d = w.desktop();
    const project = await d.api.createProject({ name: 'Local case', description: '' });
    await d.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const chat = await d.api.createChat(project.id, d.store.db.settings.modelProfiles[0].id);
    expect(await d.api.listChats(project.id)).toMatchObject([{ id: chat.id, running: false }]);
    await d.api.sendMessage(chat.id, 'Find renewal clauses.');
    expect(await d.api.listChats(project.id)).toMatchObject([{ id: chat.id, running: true }]);
    for (let i = 0; i < 400 && !d.events.some((e) => e.type === 'done' || e.type === 'error'); i++)
      await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 20));
    expect(await d.api.listChats(project.id)).toMatchObject([{ id: chat.id, running: false }]);
  }, 30_000);
});

describe('an invite link', () => {
  const token = 'a'.repeat(43);
  it('gives the server address, keeping the path of a server that holds each workspace at one', () => {
    expect(parseInviteLink(`https://review.example.com/join#${token}`)).toEqual({
      serverUrl: 'https://review.example.com',
      token,
    });
    expect(parseInviteLink(` https://cloud.example.com/acme/join#${token} `)).toEqual({
      serverUrl: 'https://cloud.example.com/acme',
      token,
    });
    expect(parseInviteLink(`https://cloud.example.com/acme/join/#${token}`).serverUrl).toBe(
      'https://cloud.example.com/acme',
    );
    expect(parseInviteLink(`http://localhost:8787/join#${token}`).serverUrl).toBe('http://localhost:8787');
  });
  it('is refused without its token, or over plain http to another computer', () => {
    expect(() => parseInviteLink('https://cloud.example.com/acme/join')).toThrow(/missing its last part/);
    expect(() => parseInviteLink(`http://cloud.example.com/acme/join#${token}`)).toThrow(/must use https/);
  });
});

describe('moving a project from this computer into the team', () => {
  it('re-points its documents to cloud storage by fingerprint and brings its whole record, once', async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop();

    // Before joining: a project on a folder on this computer, reviewed by a local profile.
    await olive.api.setProfile({ name: 'Olive at home', email: '' });
    const docs = fs.realpathSync(tempDir());
    fs.mkdirSync(path.join(docs, 'Case'));
    fs.writeFileSync(
      path.join(docs, 'Case', 'contract.txt'),
      `This Agreement ${QUOTE}.\nEither party may terminate on 90 days notice.`,
    );
    const project = await olive.api.createProject({ name: 'Local case', description: 'Kept here so far' });
    olive.picked.folder = docs;
    await olive.api.addLocalFolder(project.id);
    const chatId = await olive.review(project.id, 'Find renewal clauses.');
    const [doc] = await olive.api.listEvidence(project.id);
    await olive.api.saveAnnotation(project.id, {
      evidenceId: doc.id,
      page: 1,
      quote: QUOTE,
      color: 'yellow',
      comment: 'Check the notice period',
    });
    await olive.api.saveDocumentNote(project.id, doc.id, { title: 'Master agreement', tags: ['contract'] });
    const localId = (await olive.api.getState()).workspace.currentMemberId;
    const localEntries = olive.audit.readAll().filter((e) => e.projectId === project.id).length;

    // She joins the team; the local project is set aside and offered for moving.
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const oliveId = (await olive.api.getState()).workspace.currentMemberId;
    expect((await olive.api.listMovableProjects()).map((p) => [p.name, p.documents, p.findings, p.sessions])).toEqual([
      ['Local case', 1, 1, 1],
    ]);
    const source = (await olive.api.listMovableProjects())[0].sources[0];
    const targets = {
      [source.id]: {
        connectionId: 'conn_box',
        root: { ref: '/Case', kind: 'folder' as const, name: 'Case', path: '/Case' },
      },
    };

    // Nothing chosen yet; then the copy in the cloud differs from what was fingerprinted.
    expect((await olive.api.planMove(project.id, {})).unchosen).toEqual([docs]);
    olive.drive.put('/Case/contract.txt', 'Some other text of the same kind entirely, not the one on record.');
    const differs = await olive.api.planMove(project.id, targets);
    expect(differs).toMatchObject({ matched: [], missing: [{ name: 'contract.txt', changed: '/Case/contract.txt' }] });
    await expect(olive.api.moveProject(project.id, targets, false)).rejects.toThrow(/not found in the folders chosen/);

    // The same document in the cloud folder is found by its fingerprint, under another name.
    olive.drive.files.delete('/Case/contract.txt');
    olive.drive.put(
      '/Case/Signed/contract (final).txt',
      `This Agreement ${QUOTE}.\nEither party may terminate on 90 days notice.`,
    );
    expect(await olive.api.planMove(project.id, targets)).toMatchObject({
      matched: [{ name: 'contract.txt', from: '/Case/contract.txt', to: '/Case/Signed/contract (final).txt' }],
      missing: [],
      unchosen: [],
    });

    // The move is cut off: the server cannot take the history. It resumes, and nothing is sent twice.
    w.wire.refuse = (route, method) => method === 'POST' && route.endsWith('/entries');
    await expect(olive.api.moveProject(project.id, targets, false)).rejects.toThrow();
    w.wire.refuse = null;
    await olive.api.moveProject(project.id, targets, false);
    await expect(olive.api.moveProject(project.id, targets, false)).rejects.toThrow(/already moved/);
    expect(await olive.api.listMovableProjects()).toMatchObject([{ id: project.id, movedTo: { team: 'Review team' } }]);
    const sent = (await w.db.query<{ n: number }>('SELECT count(*)::int AS n FROM entries', [])).rows[0].n;
    // Every local entry, one relocation and the move itself.
    expect(sent).toBeGreaterThanOrEqual(localEntries + 2);
    expect(new Set((await w.db.query<{ id: string }>('SELECT id FROM entries', [])).rows.map((r) => r.id)).size).toBe(
      sent,
    );

    // In the team it is an ordinary shared project of Olive's, on the cloud folder.
    const moved = (await olive.api.getState()).projects.find((p) => p.id === project.id)!;
    expect(moved).toMatchObject({
      name: 'Local case',
      memberIds: [oliveId],
      sources: [{ id: source.id, provider: 'box', root: { path: '/Case' } }],
    });

    // Rev joins and is added. He sees all of it, credited to Olive, with the original name and times kept.
    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev', email: '', role: 'reviewer' }), '');
    const revMember = (await olive.api.getState()).workspace.members.find((m) => m.name === 'Rev')!;
    await olive.api.setComputerVerified(
      (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!.deviceId,
      true,
    );
    await olive.api.updateProject(project.id, { memberIds: [oliveId, revMember.id] });
    expect((await rev.api.getState()).projects.map((p) => p.name)).toEqual(['Local case']);

    const records = await rev.api.listEvidence(project.id);
    expect(records.find((r) => r.id === doc.id)).toMatchObject({
      provider: 'box',
      path: '/Case/Signed/contract (final).txt',
      sha256: doc.sha256,
      acquiredBy: `agent:${oliveId}`,
      relocatedFrom: { provider: 'local', path: '/Case/contract.txt' },
    });
    expect((await rev.api.listFindings(project.id)).map((f) => f.title)).toEqual(['Auto-renewal clause']);
    expect((await rev.api.listChats(project.id)).map((c) => [c.id, c.createdBy])).toEqual([[chatId, oliveId]]);
    const index = await rev.api.listFileIndex(project.id);
    expect(index.files.map((f) => [f.title, f.path, f.updatedBy])).toEqual([
      ['Master agreement', '/Case/Signed/contract (final).txt', oliveId],
    ]);

    const log = await rev.api.listAudit(project.id, 1000);
    const created = log.find((e) => e.action === 'project.create')!;
    expect(created.actor).toBe(oliveId);
    expect(created.detail.moved).toMatchObject({ by: 'Olive at home' });
    expect(log.filter((e) => e.action === 'project.create')).toHaveLength(1);
    expect(log.find((e) => e.action === 'evidence.relocate')?.detail).toMatchObject({
      evidenceId: doc.id,
      matchedBy: 'provider-hash',
      to: { provider: 'box' },
    });
    expect(log.find((e) => e.action === 'project.moved')?.detail).toMatchObject({
      entries: localEntries,
      documents: 1,
      sessions: 1,
    });
    expect(JSON.stringify(log)).not.toContain(localId);
    expect((await rev.api.verifyAudit()).ok).toBe(true);

    // Back on this computer alone, the local copy is there, marked moved, and cannot be changed.
    await olive.api.syncSignOut();
    const local = (await olive.api.getState()).projects.find((p) => p.id === project.id)!;
    expect(local.movedTo).toMatchObject({ team: 'Review team' });
    await expect(olive.api.updateProject(project.id, { description: 'changed' })).rejects.toThrow(
      /was moved to Review team/,
    );
  }, 60_000);

  it('finishes a move whose registration reached the server but whose answer was lost', async () => {
    const w = await world();
    const olive = w.desktop();
    const docs = fs.realpathSync(tempDir());
    fs.mkdirSync(path.join(docs, 'Case'));
    fs.writeFileSync(
      path.join(docs, 'Case', 'contract.txt'),
      `This Agreement ${QUOTE}.\nEither party may terminate on 90 days notice.`,
    );
    const project = await olive.api.createProject({ name: 'Local case', description: '' });
    olive.picked.folder = docs;
    await olive.api.addLocalFolder(project.id);
    await olive.review(project.id, 'Find renewal clauses.');
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const source = (await olive.api.listMovableProjects())[0].sources[0];
    const targets = {
      [source.id]: {
        connectionId: 'conn_box',
        root: { ref: '/Case', kind: 'folder' as const, name: 'Case', path: '/Case' },
      },
    };

    w.wire.lose = (route, method) => method === 'POST' && route === '/projects';
    await expect(olive.api.moveProject(project.id, targets, false)).rejects.toThrow();
    w.wire.lose = null;
    await olive.api.moveProject(project.id, targets, false);
    expect((await olive.api.listMovableProjects())[0].movedTo).toMatchObject({ team: 'Review team' });
    expect((await olive.api.listFindings(project.id)).map((f) => f.title)).toEqual(['Auto-renewal clause']);
  }, 60_000);

  it("lets owners and reviewers take turns in a shared session, running it with its starter's settings, and keeps viewers out", async () => {
    const w = await world();
    const olive = w.desktop();
    const rev = w.desktop();
    const vic = w.desktop();
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const project = await olive.api.createProject({ name: 'Acme', description: '' });
    await olive.api.addSource(project.id, 'conn_box', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const chatId = await olive.review(project.id, 'Find renewal clauses.');
    await rev.api.syncJoin(await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' }), '');
    await vic.api.syncJoin(await olive.api.inviteMember({ name: 'Vic Viewer', email: '', role: 'viewer' }), '');
    const members = (await olive.api.getState()).workspace.members;
    for (const c of (await olive.api.listComputers()).filter((x) => !x.thisComputer))
      await olive.api.setComputerVerified(c.deviceId, true);
    await olive.api.updateProject(project.id, { memberIds: members.map((m) => m.id) });
    for (const d of [rev, vic]) {
      await d.api.getState();
      for (const c of (await d.api.listComputers()).filter((x) => !x.thisComputer))
        await d.api.setComputerVerified(c.deviceId, true);
    }
    // Olive's model needs a key; it goes to the reviewers with the session, encrypted for their computers only.
    await olive.api.setChatShared(chatId, true);

    expect((await rev.api.listChats(project.id)).find((c) => c.id === chatId)).toMatchObject({ shared: true });
    await expect(vic.api.sendMessage(chatId, 'me too')).rejects.toThrow(/Viewers cannot/);

    // Rev sends: it goes into the session's queue, Rev's app takes the lock and runs it with the shared settings.
    const from = rev.events.length;
    expect(await rev.api.sendMessage(chatId, 'Anything about termination?')).toEqual({ queued: true });
    for (
      let i = 0;
      i < 600 && !rev.events.slice(from).some((e) => e.chatId === chatId && (e.type === 'done' || e.type === 'error'));
      i++
    )
      await new Promise((r) => setTimeout(r, 10));
    const failed = rev.events.slice(from).find((e) => e.type === 'error');
    expect(failed && failed.type === 'error' ? failed.message : null).toBeNull();
    await new Promise((r) => setTimeout(r, 200));

    // Everyone reads the same conversation: Olive's turn, then Rev's, each answered.
    const users = (c: { turns: { role: string; text?: string; by?: string }[] }) =>
      c.turns.filter((t) => t.role === 'user').map((t) => [t.text, t.by]);
    const revMember = members.find((m) => m.name === 'Rev Reviewer')!;
    const expected = [
      ['Find renewal clauses.', members[0].id],
      ['Anything about termination?', revMember.id],
    ];
    expect(users(await olive.api.getChat(chatId))).toEqual(expected);
    expect(users(await vic.api.getChat(chatId))).toEqual(expected);
    expect((await olive.api.getChat(chatId)).turns.at(-1)).toMatchObject({
      role: 'assistant',
      text: 'Recorded one finding.',
    });
    // The lock was given up, and nothing is left waiting.
    expect(await rev.api.listQueued(chatId)).toEqual([]);

    // The settings, with the API key and sign-ins, are on the server only as ciphertext, and viewers are not given their key.
    const row = (await w.db.query<{ config: string }>('SELECT config FROM chats WHERE id = $1', [chatId])).rows[0];
    expect(row.config).not.toContain('scripted-model');
    const holders = (
      await w.db.query<{ name: string }>(
        'SELECT m.name FROM chat_keys k JOIN devices d ON d.id = k.device_id JOIN members m ON m.id = d.member_id WHERE k.chat_id = $1 ORDER BY m.name',
        [chatId],
      )
    ).rows.map((r) => r.name);
    expect(holders).toEqual(['Olive Owner', 'Rev Reviewer']);

    // Unshared, it is Olive's alone again, and keeps Rev's turn.
    await olive.api.setChatShared(chatId, false);
    await expect(rev.api.sendMessage(chatId, 'and?')).rejects.toThrow(/Only the person who started/);
    expect(users(await olive.api.getChat(chatId))).toEqual(expected);
  }, 60_000);
});

describe("a Dropbox shared folder kept at a different place in each member's Dropbox", () => {
  it("is found in each member's own Dropbox, and a teammate opens the same documents with their own account", async () => {
    const w = await world();
    const contract = `This Agreement ${QUOTE}.`;
    // The same shared folder: Olive keeps it at /Case, Rev at /Clients/2026/Case, and Dropbox gives each their own ids.
    const oliveDbx = fakeDropbox({ mount: '/Case', ids: 'olive', files: { '/contract.txt': contract } });
    const revDbx = fakeDropbox({ mount: '/Clients/2026/Case', ids: 'rev', files: { '/contract.txt': contract } });
    const olive = w.desktop({ connector: oliveDbx.connector });
    const rev = w.desktop({ connector: revDbx.connector });
    for (const d of [olive, rev])
      d.store.db.connections.push({
        id: 'conn_dbx',
        provider: 'dropbox',
        label: 'me@example.test',
        addedBy: 'x',
        addedAt: '',
      });

    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const project = await olive.api.createProject({ name: 'Shared Dropbox', description: '' });
    await olive.api.addSource(project.id, 'conn_dbx', {
      ref: 'id:olive/',
      kind: 'folder',
      name: 'Case',
      path: '/Case',
    });
    expect((await olive.api.getState()).projects[0].sources[0]).toMatchObject({
      root: { path: '/Case' },
      anchor: { sharedFolderId: '77', inside: '', seenAt: '/Case' },
    });
    await olive.review(project.id, 'Find renewal clauses.');
    const [record] = await olive.api.listEvidence(project.id);
    expect(record).toMatchObject({
      fileRef: '/Case/contract.txt', // the assistant opened it by Olive's path
      path: '/Case/contract.txt',
      inFolder: '/contract.txt',
    });

    const invite = await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' });
    await rev.api.syncJoin(invite, '');
    const oliveId = (await olive.api.getState()).workspace.currentMemberId;
    const revMember = (await olive.api.getState()).workspace.members.find((m) => m.name === 'Rev Reviewer')!;
    const revComputer = (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!;
    await olive.api.setComputerVerified(revComputer.deviceId, true);
    await olive.api.updateProject(project.id, { memberIds: [oliveId, revMember.id] });

    // Rev's app finds the folder in Rev's own Dropbox, where Rev keeps it.
    const revSource = (await rev.api.getState()).projects[0].sources[0];
    expect(revSource).toMatchObject({ connectionId: 'conn_dbx', root: { path: '/Clients/2026/Case', ref: 'id:rev/' } });
    expect(revSource.unreachable).toBeUndefined();

    // Olive's record names a file id Rev's Dropbox does not know; Rev's app finds it by its place in the folder.
    const viewed = await rev.api.viewDocument(project.id, record.id);
    expect(JSON.stringify(viewed)).toContain('renews automatically');
    expect(revDbx.asked).toContain('/Clients/2026/Case/contract.txt');

    // Rev opens a file from Rev's own listing: it is inside the project's folder as Rev's Dropbox has it.
    const id = await rev.api.openSourceFile(project.id, revSource.id, 'id:rev/contract.txt');
    expect((await rev.api.listEvidence(project.id)).find((e) => e.id === id)).toMatchObject({
      path: '/Clients/2026/Case/contract.txt',
      inFolder: '/contract.txt',
    });

    // What Rev's computer found stays Rev's: Olive's app still has the folder at Olive's place.
    await olive.api.updateProject(project.id, { name: 'Shared Dropbox, renamed' });
    await rev.api.updateProject(project.id, { description: 'Seen by Rev' });
    expect((await olive.api.getState()).projects[0].sources[0].root).toMatchObject({ path: '/Case' });
    expect((await rev.api.getState()).projects[0].sources[0].root).toMatchObject({ path: '/Clients/2026/Case' });
  }, 60_000);

  it('tells a teammate whose Dropbox has not been given the shared folder what to do', async () => {
    const w = await world();
    const olive = w.desktop({
      connector: fakeDropbox({ mount: '/Case', ids: 'olive', files: { '/a.txt': 'a' } }).connector,
    });
    const rev = w.desktop({ connector: fakeDropbox({ mount: null, ids: 'rev', files: { '/a.txt': 'a' } }).connector });
    for (const d of [olive, rev])
      d.store.db.connections.push({
        id: 'conn_dbx',
        provider: 'dropbox',
        label: 'me@example.test',
        addedBy: 'x',
        addedAt: '',
      });
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const project = await olive.api.createProject({ name: 'Not shared yet', description: '' });
    await olive.api.addSource(project.id, 'conn_dbx', {
      ref: 'id:olive/',
      kind: 'folder',
      name: 'Case',
      path: '/Case',
    });
    const invite = await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' });
    await rev.api.syncJoin(invite, '');
    const oliveId = (await olive.api.getState()).workspace.currentMemberId;
    const revMember = (await olive.api.getState()).workspace.members.find((m) => m.name === 'Rev Reviewer')!;
    const revComputer = (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!;
    await olive.api.setComputerVerified(revComputer.deviceId, true);
    await olive.api.updateProject(project.id, { memberIds: [oliveId, revMember.id] });

    const source = (await rev.api.getState()).projects[0].sources[0];
    expect(source.unreachable).toMatch(/has not been given/);
    // That note is Rev's alone: it never reaches Olive.
    await rev.api.updateProject(project.id, { description: 'Seen by Rev' });
    expect((await olive.api.getState()).projects[0].sources[0].unreachable).toBeUndefined();
  }, 60_000);

  it("lets a teammate whose Dropbox has one of the project's folders work in it, and reads nothing of the others by any path", async () => {
    const w = await world();
    const contract = `This Agreement ${QUOTE}.`;
    const board = { ns: '88', files: { '/minutes.txt': 'Board minutes: confidential.' } };
    const oliveDbx = fakeDropbox({
      mount: '/Case',
      ids: 'olive',
      files: { '/contract.txt': contract },
      more: [{ ...board, mount: '/Board' }],
    });
    // Rev has been given the case folder only. Rev also has a folder of their own at /Board, which is not the board's.
    const revDbx = fakeDropbox({
      mount: '/Clients/Case',
      ids: 'rev',
      files: { '/contract.txt': contract },
      more: [
        { ...board, mount: null },
        { ns: '99', mount: '/Board', files: { '/minutes.txt': "Rev's own notes." } },
      ],
    });
    const olive = w.desktop({ connector: oliveDbx.connector });
    const rev = w.desktop({ connector: revDbx.connector });
    for (const d of [olive, rev])
      d.store.db.connections.push({
        id: 'conn_dbx',
        provider: 'dropbox',
        label: 'me@example.test',
        addedBy: 'x',
        addedAt: '',
      });

    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const project = await olive.api.createProject({ name: 'Two folders', description: '' });
    await olive.api.addSource(project.id, 'conn_dbx', {
      ref: 'id:olive/',
      kind: 'folder',
      name: 'Case',
      path: '/Case',
    });
    await olive.api.addSource(project.id, 'conn_dbx', {
      ref: 'id:olive@88/',
      kind: 'folder',
      name: 'Board',
      path: '/Board',
    });
    const [caseSource, boardSource] = (await olive.api.getState()).projects[0].sources;
    await olive.review(project.id, 'Find renewal clauses.');
    const boardRecord = await olive.api.openSourceFile(project.id, boardSource.id, '/Board/minutes.txt');
    const caseRecord = (await olive.api.listEvidence(project.id)).find((e) => e.sourceId === caseSource.id)!;

    const invite = await olive.api.inviteMember({ name: 'Rev Reviewer', email: '', role: 'reviewer' });
    await rev.api.syncJoin(invite, '');
    const oliveId = (await olive.api.getState()).workspace.currentMemberId;
    const revMember = (await olive.api.getState()).workspace.members.find((m) => m.name === 'Rev Reviewer')!;
    const revComputer = (await olive.api.listComputers()).find((c) => c.memberId === revMember.id)!;
    await olive.api.setComputerVerified(revComputer.deviceId, true);
    await olive.api.updateProject(project.id, { memberIds: [oliveId, revMember.id] });

    // Rev's app finds the case folder in Rev's Dropbox; the board folder is marked, not looked for by Olive's path.
    const [revCase, revBoard] = (await rev.api.getState()).projects[0].sources;
    expect(revCase).toMatchObject({ root: { path: '/Clients/Case' } });
    expect(revCase.unreachable).toBeUndefined();
    expect(revBoard.unreachable).toMatch(/has not been given/);

    // Rev works in the case folder as usual.
    expect(JSON.stringify(await rev.api.viewDocument(project.id, caseRecord.id))).toContain('renews automatically');

    // Nothing in the board folder is opened, listed or searched on Rev's computer, by id or by path.
    await expect(rev.api.viewDocument(project.id, boardRecord)).rejects.toThrow(/no access/);
    await expect(rev.api.openSourceFile(project.id, revBoard.id, '/Board/minutes.txt')).rejects.toThrow(
      /cannot be opened on this computer/,
    );
    const found = await rev.api.searchProject(project.id, 'minutes');
    expect(found.providers.find((p) => p.sourceId === revBoard.id)).toMatchObject({
      error: expect.stringMatching(/no access/),
    });
    expect((await rev.api.listFileIndex(project.id)).others.map((f) => f.path)).toEqual(['/Clients/Case/contract.txt']);
    // (Its folder id was asked about once, which Dropbox refuses; no path of Olive's was.)
    expect(revDbx.asked.filter((p) => /board|minutes/i.test(p))).toEqual([]);
  }, 60_000);
});

describe("the workspace's AI provider setup", () => {
  it('is not offered by a server the team runs itself: nothing shows, and an owner cannot set one', async () => {
    const w = await world();
    const olive = w.desktop();
    await olive.api.syncJoin(w.link(w.ownerToken), '');
    const state = await olive.api.getState();
    expect(state.workspaceProvider).toEqual({ available: false, setup: null });
    expect(state.settings.modelProfiles.some((p) => p.id === WORKSPACE_PROFILE_ID)).toBe(false);
    await expect(
      olive.api.saveWorkspaceProvider({ name: 'Firm', kind: 'anthropic', model: 'm', dataPolicy: '' }, 'sk-x'),
    ).rejects.toThrow(/CiteSeal Cloud feature/);
  });
});

// End-to-end: two "desktops" (separate data folders) against the real dev stack.
// Needs a FRESH stack, because it creates members and projects:
//   cd server && docker compose -f docker-compose.dev.yml down -v && docker compose -f docker-compose.dev.yml up -d --build
//   npm run test:e2e
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { OAUTH_REDIRECT_URI } from '../src/main/oauth';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import type { ModelProvider, ModelResponse } from '../src/main/models/types';
import type { AgentEvent, ToolCall, Turn } from '../src/shared/types';
import { FakeDrive, tempDir } from '../tests/helpers';

const CONFIG = { serverUrl: 'http://localhost:8787', issuer: 'http://localhost:5556/dex', clientId: 'forensic-harness-desktop' };

/** Stands in for the person at the browser: follows Dex's redirects and submits the login form. */
function browserAs(email: string) {
  return async (authorizeUrl: string) => {
    let url = authorizeUrl;
    let init: RequestInit = { redirect: 'manual' };
    for (let hop = 0; hop < 12; hop++) {
      if (url.startsWith(OAUTH_REDIRECT_URI)) {
        await fetch(url); // deliver the code to the app's loopback listener
        return;
      }
      const res = await fetch(url, init);
      init = { redirect: 'manual' };
      const location = res.headers.get('location');
      if (location) {
        url = new URL(location, url).toString();
      } else if (res.status === 200 && (await res.text()).includes('name="password"')) {
        init = {
          redirect: 'manual', method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ login: email, password: 'password' }),
        };
      } else {
        throw new Error(`Unexpected sign-in page at ${url} (${res.status})`);
      }
    }
    throw new Error('Sign-in did not complete');
  };
}

/**
 * A model that follows a fixed script: open the contract, record one finding quoting it, then answer.
 * Lets the whole review path run for real (tools, evidence, citations, sharing) without a model endpoint.
 */
function scriptedReviewer(quote: string): ModelProvider {
  return {
    async run(req): Promise<ModelResponse> {
      const last = req.turns[req.turns.length - 1] as Turn;
      const call = (name: string, input: unknown): ToolCall => ({ id: `call_${req.turns.length}`, name, input });
      const reply = (toolCalls: ToolCall[], text = ''): ModelResponse =>
        ({ text, toolCalls, stop: toolCalls.length ? 'tool_use' : 'end', servedModel: 'scripted-model' });
      if (last.role === 'user') return reply([call('list_sources', {})]);
      if (last.role !== 'tool') throw new Error('unexpected turn');
      const result = last.results[0];
      if (result.name === 'list_sources') {
        const sourceId = (JSON.parse(result.content) as { source_id: string; provider: string }[]).find((x) => x.provider === 'Box')!.source_id;
        return reply([call('open_document', { source_id: sourceId, file_id: '/Case/contract.txt' })]);
      }
      if (result.name === 'open_document' && !result.isError) {
        const head = JSON.parse(result.content.split('\n')[0]) as { evidence_id: string };
        return reply([call('record_finding', {
          title: 'Auto-renewal clause', summary: 'The agreement renews yearly unless terminated.', severity: 'medium',
          citations: [{ evidence_id: head.evidence_id, page: 1, quote }],
        })]);
      }
      return reply([], result.isError ? `Stopped: ${result.content}` : 'Recorded one finding.');
    },
  };
}

function desktop(email: string) {
  const dir = tempDir();
  const store = new Store(dir);
  const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
  const drive = new FakeDrive(); // this person's own view of the cloud drive
  const events: AgentEvent[] = [];
  const script = { quote: 'renews automatically for successive one-year terms' };
  const api = createApi({
    store, audit, secrets: new MemorySecretStore(), evidence: new EvidenceStore(dir, store, audit),
    openUrl: browserAs(email), emit: (e) => events.push(e), chooseSavePath: async () => null,
    connectorFor: () => drive, modelProviderFor: () => scriptedReviewer(script.quote),
  });
  store.db.connections.push({ id: `conn_${email}`, provider: 'box', label: email, addedBy: 'x', addedAt: '' });
  /** Start a review and wait for the run to end. */
  const review = async (projectId: string, prompt: string) => {
    const chat = await api.createChat(projectId, store.db.settings.defaultModelProfileId!);
    const from = events.length;
    await api.sendMessage(chat.id, prompt);
    await until(async () => events.slice(from).some((e) => e.chatId === chat.id && (e.type === 'done' || e.type === 'error')));
    const failure = events.slice(from).find((e) => e.type === 'error');
    if (failure && failure.type === 'error') throw new Error(failure.message);
    return chat.id;
  };
  return { api, store, audit, drive, review, script };
}

const until = async (cond: () => Promise<boolean>) => {
  for (let i = 0; i < 50; i++) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('condition not reached');
};

describe('desktop <-> workspace server', () => {
  const owner = desktop('owner@example.test');
  const reviewer = desktop('reviewer@example.test');
  const viewer = desktop('viewer@example.test');
  let projectId = '';

  it('keeps a desktop in local mode when the account has not been invited', async () => {
    const localProject = await reviewer.api.createProject({ name: 'My local project', description: '' });
    await reviewer.api.saveSyncConfig(CONFIG);
    await expect(reviewer.api.syncSignIn()).rejects.toThrow(/not been invited/);
    const state = await reviewer.api.getState();
    expect(state.sync).toMatchObject({ signedIn: false, status: 'local' });
    expect(state.projects.map((p) => p.id)).toEqual([localProject.id]);
  });

  it('signs the bootstrap owner in and switches the desktop to the shared workspace', async () => {
    await owner.api.createProject({ name: 'Owner local project', description: '' });
    await owner.api.saveSyncConfig(CONFIG);
    await owner.api.syncSignIn();
    const state = await owner.api.getState();
    expect(state.sync).toMatchObject({ signedIn: true, status: 'online' });
    expect(state.projects).toEqual([]); // the local project is set aside, not uploaded
    const me = state.workspace.members.find((m) => m.id === state.workspace.currentMemberId)!;
    expect(me).toMatchObject({ email: 'owner@example.test', name: 'Olive Owner', role: 'owner', status: 'active' });
    await expect(owner.api.updateWorkspace({ currentMemberId: me.id })).rejects.toThrow(/sign out/);
    await expect(owner.api.saveSyncConfig({ ...CONFIG, serverUrl: 'http://elsewhere.test' })).rejects.toThrow(/Sign out/);
  });

  it('shares members, projects and sources between desktops according to role', async () => {
    await owner.api.saveMember({ email: 'reviewer@example.test', name: '', role: 'reviewer' });
    await owner.api.saveMember({ email: 'viewer@example.test', name: '', role: 'viewer' });
    const project = await owner.api.createProject({ name: 'Shared review', description: 'vendor contracts' });
    projectId = project.id;
    owner.store.db.connections.unshift({ id: 'conn_owner', provider: 'dropbox', label: 'owner-dropbox', addedBy: 'x', addedAt: '' });
    await owner.api.addSource(projectId, 'conn_owner', null);
    const ownerView = (await owner.api.getState()).projects[0];
    expect(ownerView.sources).toHaveLength(1);
    expect(ownerView.sources[0]).toMatchObject({ provider: 'dropbox', root: null, connectionId: 'conn_owner' });

    await reviewer.api.syncSignIn();
    await viewer.api.saveSyncConfig(CONFIG);
    await viewer.api.syncSignIn();
    expect((await reviewer.api.getState()).projects).toEqual([]); // invited to the workspace, not yet to the project

    const members = (await owner.api.getState()).workspace.members;
    expect(members.map((m) => [m.email, m.role, m.status]).sort()).toEqual([
      ['owner@example.test', 'owner', 'active'], ['reviewer@example.test', 'reviewer', 'active'], ['viewer@example.test', 'viewer', 'active'],
    ]);
    await owner.api.updateProject(projectId, { memberIds: members.map((m) => m.id) });

    const reviewerView = (await reviewer.api.getState()).projects;
    expect(reviewerView.map((p) => p.name)).toEqual(['Shared review']);
    // The reviewer has not connected their own Dropbox, so the shared source has no connection for them yet.
    expect(reviewerView[0].sources[0]).toMatchObject({ id: ownerView.sources[0].id, connectionId: '' });

    await reviewer.api.updateProject(projectId, { description: 'vendor contracts, 2026 renewals' });
    expect((await owner.api.getState()).projects[0].description).toBe('vendor contracts, 2026 renewals');

    const viewerState = await viewer.api.getState();
    expect(viewerState.projects.map((p) => p.name)).toEqual(['Shared review']);
    await expect(viewer.api.createProject({ name: 'nope', description: '' })).rejects.toThrow(/owner or reviewer/);
    await expect(viewer.api.removeSource(projectId, ownerView.sources[0].id)).rejects.toThrow(/owner or reviewer/);
    await expect(reviewer.api.saveMember({ email: 'x@example.test', name: '', role: 'owner' })).rejects.toThrow(/owner role/);
  });

  it('forwards desktop audit events to the server chain under the signed-in identity', async () => {
    await reviewer.api.verifyEvidence(projectId); // records evidence.verify locally
    await until(async () => (await reviewer.api.getState()).sync.pendingAuditEvents === 0);

    const log = await owner.api.listAudit(projectId, 100); // newest first, read from the server
    const reviewerId = (await reviewer.api.getState()).workspace.currentMemberId;
    expect(log[0]).toMatchObject({ action: 'evidence.verify', actor: reviewerId });
    expect(log[0].detail).toMatchObject({ checked: 0, device: reviewer.store.db.deviceId });
    expect(log.map((e) => e.action).reverse()).toEqual(['project.create', 'source.add', 'project.set_members', 'project.update', 'evidence.verify']);
    expect(await viewer.api.verifyAudit()).toMatchObject({ ok: true });
    await expect(reviewer.api.listAudit(null, 10)).rejects.toThrow(/owner role/);
    const all = await owner.api.listAudit(null, 200);
    expect(all.filter((e) => e.action === 'app.sign_in')).toHaveLength(3);
  });

  const CONTRACT = 'This Agreement renews automatically for successive one-year terms.\nEither party may terminate on 90 days notice.';
  let reviewerChat = '';

  it('shares a reviewer\'s finding, evidence record and conversation with the team', async () => {
    await owner.api.addSource(projectId, 'conn_owner@example.test', null); // a Box source alongside the Dropbox one
    reviewer.drive.put('/Case/contract.txt', CONTRACT);
    await reviewer.api.getState(); // pick up the new source
    reviewerChat = await reviewer.review(projectId, 'Check the renewal terms.');
    const reviewerId = (await reviewer.api.getState()).workspace.currentMemberId;

    const findings = await owner.api.listFindings(projectId);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ title: 'Auto-renewal clause', status: 'proposed', proposedBy: 'Claude Opus 5.5 / claude-opus-5-5' });
    expect((findings[0] as unknown as { createdBy: string }).createdBy).toBe(reviewerId);

    const evidence = await owner.api.listEvidence(projectId);
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({
      name: 'contract.txt', acquiredBy: `agent:${reviewerId}`, onThisDevice: false, hashConflict: false,
      sha256: findings[0].citations[0].sha256, providerHashVerified: true,
    });
    expect((await reviewer.api.listEvidence(projectId))[0].onThisDevice).toBe(true);

    // The owner can read the reviewer's conversation but not add to it.
    const chats = await owner.api.listChats(projectId);
    expect(chats.map((c) => [c.id, c.title, c.createdBy, c.modelLabel])).toEqual([[reviewerChat, 'Check the renewal terms.', reviewerId, 'Claude Opus 5.5 · claude-opus-5-5']]);
    const transcript = await owner.api.getChat(reviewerChat);
    expect(transcript.turns.map((t) => t.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool', 'assistant', 'tool', 'assistant']);
    expect(transcript.turns.at(-1)).toMatchObject({ role: 'assistant', text: 'Recorded one finding.' });
    await expect(owner.api.sendMessage(reviewerChat, 'and termination?')).rejects.toThrow(/Only the person who started/);
  });

  it('applies a review decision for everyone and refuses it from a viewer', async () => {
    const [finding] = await viewer.api.listFindings(projectId);
    await expect(viewer.api.setFindingStatus(finding.id, 'confirmed')).rejects.toThrow(/owner or reviewer/);
    await owner.api.setFindingStatus(finding.id, 'confirmed');
    const ownerId = (await owner.api.getState()).workspace.currentMemberId;
    expect((await reviewer.api.listFindings(projectId))[0]).toMatchObject({ status: 'confirmed', reviewedBy: ownerId });
  });

  it('refuses a finding whose quote is not in the document, on the desktop, before it reaches the server', async () => {
    reviewer.script.quote = 'renews automatically for successive five-year terms';
    const chatId = await reviewer.review(projectId, 'Check again.');
    const last = (await reviewer.api.getChat(chatId)).turns.at(-1);
    expect(last).toMatchObject({ role: 'assistant' });
    expect((last as { text: string }).text).toMatch(/does not appear verbatim/);
    expect(await owner.api.listFindings(projectId)).toHaveLength(1);
    reviewer.script.quote = 'renews automatically for successive one-year terms';
  });

  it('flags the same file version hashing differently on two computers', async () => {
    // The owner's download of the same version of the same file comes back with different bytes.
    owner.drive.put('/Case/contract.txt', CONTRACT.replace('one-year', 'ten-year'));
    owner.script.quote = 'renews automatically for successive ten-year terms';
    await owner.review(projectId, 'Check the renewal terms.');

    for (const d of [owner, reviewer, viewer]) {
      const records = await d.api.listEvidence(projectId);
      expect(records.map((r) => r.hashConflict)).toEqual([true, true]);
      expect(new Set(records.map((r) => r.sha256)).size).toBe(2);
    }
    const log = await owner.api.listAudit(projectId, 200);
    const conflict = log.find((e) => e.action === 'evidence.hash_conflict')!;
    expect(conflict).toMatchObject({ actor: 'system' });
    expect((conflict.detail as { path: string }).path).toBe('/Case/contract.txt');
  });

  it('keeps one verifiable server chain covering everything both desktops did', async () => {
    await until(async () => (await reviewer.api.getState()).sync.pendingAuditEvents === 0 && (await owner.api.getState()).sync.pendingAuditEvents === 0);
    const actions = new Set((await owner.api.listAudit(projectId, 500)).map((e) => e.action));
    for (const expected of ['chat.create', 'chat.user_message', 'model.response', 'agent.tool_call', 'evidence.acquire',
      'finding.record', 'finding.review', 'finding.rejected_unverified', 'evidence.hash_conflict']) {
      expect(actions, expected).toContain(expected);
    }
    // finding.record must appear once per finding: written by the server, not also forwarded by the desktop.
    const records = (await owner.api.listAudit(projectId, 500)).filter((e) => e.action === 'finding.record');
    expect(records).toHaveLength(2);
    expect(await owner.api.verifyAudit()).toMatchObject({ ok: true });
  });

  it('restores the local workspace on sign-out', async () => {
    await reviewer.api.syncSignOut();
    const state = await reviewer.api.getState();
    expect(state.sync).toMatchObject({ signedIn: false, status: 'local' });
    expect(state.projects.map((p) => p.name)).toEqual(['My local project']);
    expect(state.workspace.members.map((m) => m.name)).toEqual(['Owner']);
  });
});

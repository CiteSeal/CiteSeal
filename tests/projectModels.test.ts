import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import type { ModelRequest } from '../src/main/models/types';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { describeAudit } from '../src/shared/auditText';
import type { AgentEvent } from '../src/shared/types';
import { visionKey } from '../src/shared/vision';
import { fixture, scanPdf, tempDir } from './helpers';

const until = async (check: () => boolean) => {
  for (let i = 0; i < 400 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
};

describe("a project's models", () => {
  async function setup() {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    evidence.ocr = async () => ({ text: 'Scanned words', confidence: 90, lines: [] });
    const fx = fixture();
    fx.drive.put('/Case/letter.pdf', await scanPdf([{}]));
    const events: AgentEvent[] = [];
    // The session's model cannot see; it asks to look at page 1, then answers with what it was told.
    const textAsked: ModelRequest[] = [];
    const eyesAsked: ModelRequest[] = [];
    /** Which of the Eyes provider's models each call was made for. */
    const eyesModels: string[] = [];
    let docId = '';
    const textModel = {
      async run(req: ModelRequest) {
        if (req.tools.length === 0)
          return { text: 'A title', toolCalls: [], stop: 'end' as const, servedModel: 'blind' };
        textAsked.push(req);
        if (!req.turns.some((t) => t.role === 'tool'))
          return {
            text: '',
            toolCalls: [
              { id: 'v1', name: 'view_image', input: { evidence_id: docId, page: 1, look_for: 'the stamp' } },
            ],
            stop: 'tool_use' as const,
            servedModel: 'blind',
          };
        return { text: 'The stamp reads RECEIVED.', toolCalls: [], stop: 'end' as const, servedModel: 'blind' };
      },
    };
    const eyes = {
      async run(req: ModelRequest) {
        eyesAsked.push(req);
        return {
          text: 'A letter. Stamp top right: RECEIVED MAR 30 2006.',
          toolCalls: [],
          stop: 'end' as const,
          servedModel: 'eyes-1',
        };
      },
    };
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: (e) => events.push(e),
      chooseSavePath: async () => null,
      connectorFor: () => fx.drive,
      publicIp: async () => null,
      modelProviderFor: (p) => {
        if (p.name !== 'Eyes') return textModel as never;
        eyesModels.push(p.model);
        return eyes as never;
      },
      prepareImage: async (bytes) => ({ mediaType: 'image/png', bytes }),
    });
    const blind = {
      name: 'Text',
      kind: 'openai-compatible' as const,
      model: 'text-1',
      baseUrl: 'http://localhost:1/v1',
      dataPolicy: '',
    };
    const seeing = { ...blind, name: 'Eyes', model: 'eyes-1' };
    const textId = await api.saveModelProfile(blind);
    const eyesId = await api.saveModelProfile(seeing);
    store.db.settings.visionModels = { [visionKey(blind)]: false, [visionKey(seeing)]: true };
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'P', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const doc = await evidence.acquire({
      projectId: project.id,
      source: store.db.projects[0].sources[0],
      connector: fx.drive,
      fileRef: '/Case/letter.pdf',
      actor: store.db.projects[0].memberIds[0],
    });
    docId = doc.id;
    return { api, store, audit, events, project, textId, eyesId, textAsked, eyesAsked, eyesModels };
  }

  it('are kept on this computer for the project, and each change is recorded in plain words', async () => {
    const f = await setup();
    // Each is a provider and one of its models: the profile's own model is kept as no model of its own.
    await f.api.setProjectModels(f.project.id, {
      model: { profileId: f.textId, model: 'text-1' },
      vision: { profileId: f.eyesId, model: 'eyes-2' },
      backup: { profileId: f.eyesId, model: 'eyes-1' },
      transcribeFrom: 'pictures',
    });
    expect(f.store.db.settings.projectModels?.[f.project.id]).toEqual({
      model: f.textId,
      vision: f.eyesId,
      visionModelId: 'eyes-2',
      transcribeFrom: 'pictures',
    });
    expect(f.store.db.settings.backupReaders?.[f.project.id]).toBe(f.eyesId);
    // Back to the defaults: nothing is kept for the project.
    await f.api.setProjectModels(f.project.id, { model: null, vision: null, backup: null, transcribeFrom: 'ocr' });
    expect(f.store.db.settings.projectModels?.[f.project.id]).toBeUndefined();
    expect(f.store.db.settings.backupReaders?.[f.project.id]).toBeUndefined();
    // The same again changes nothing and records nothing.
    await f.api.setProjectModels(f.project.id, { model: null });
    const said = f.audit
      .readAll()
      .filter((e) => e.action === 'project.models')
      .map((e) => describeAudit(e, { evidence: () => undefined, member: () => 'Me' }));
    expect(said).toHaveLength(2);
    expect(said[0]).toContain('new sessions start on Text (text-1)');
    expect(said[0]).toContain('Eyes (eyes-2) looks at pictures for a session whose model cannot');
    expect(said[0]).toContain("Eyes (eyes-1) reads what a session's model's provider refuses");
    expect(said[0]).toContain('transcripts are made from page pictures');
    expect(said[1]).toContain('new sessions start on the default model');
    await expect(
      f.api.setProjectModels(f.project.id, { vision: { profileId: 'model_nope', model: 'x' } }),
    ).rejects.toThrow();
  });

  it('have the model for pictures look for a session whose model cannot, and only that model is sent the picture', async () => {
    const f = await setup();
    // Another of the provider's models than the profile's own.
    await f.api.setProjectModels(f.project.id, { vision: { profileId: f.eyesId, model: 'eyes-2' } });
    const chat = await f.api.createChat(f.project.id, f.textId);
    await f.api.sendMessage(chat.id, 'What does the stamp on the letter say?');
    await until(() => f.events.some((e) => e.type === 'done' && e.chatId === chat.id));

    expect(f.eyesAsked).toHaveLength(1);
    expect(f.eyesModels).toEqual(['eyes-2']);
    expect(f.eyesAsked[0].images?.size).toBe(1);
    expect(f.eyesAsked[0].turns[0]).toMatchObject({ text: expect.stringContaining('the stamp') });
    // The session's model was given what the other model saw, as words, and no picture.
    const answer = f.textAsked.at(-1)!;
    expect(answer.images?.size ?? 0).toBe(0);
    const result = answer.turns.flatMap((t) => (t.role === 'tool' ? t.results : [])).find((r) => r.id === 'v1')!;
    expect(result.content).toContain('RECEIVED MAR 30 2006');
    expect(result.content).toContain('Eyes looked at it for you');
    expect(result.images).toBeUndefined();
    // Sent there, and said so in the audit log.
    const sent = f.audit.readAll().find((e) => e.action === 'model.request' && e.detail.purpose === 'look')!;
    expect(describeAudit(sent, { evidence: () => 'letter.pdf', member: () => 'Me' })).toContain(
      'page 1 of “letter.pdf” as a picture, to look at it for a session whose model does not read pictures',
    );
  });

  it('without a model for pictures, leave a session on a model that cannot see as it was', async () => {
    const f = await setup();
    const chat = await f.api.createChat(f.project.id, f.textId);
    await f.api.sendMessage(chat.id, 'What does the stamp on the letter say?');
    await until(() => f.events.some((e) => e.type === 'done' && e.chatId === chat.id));
    expect(f.eyesAsked).toHaveLength(0);
    // The picture went to the session's own model, as before.
    expect(f.textAsked.at(-1)!.images?.size).toBe(1);
  });
});

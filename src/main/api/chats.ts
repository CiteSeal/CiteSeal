import type { Api, ChatMeta, EvidenceRecord, ImageRef } from '../../shared/types';
import { accessOf, fitThinking, missingKey } from '../../shared/providers';
import { THINKING_ORDER } from '../../shared/types';
import { runAgentTurn } from '../agent/loop';
import { createTools } from '../agent/tools';
import { createModelProvider, describeModelError, modelKeyName } from '../models';
import { evidenceImage } from '../forensics/images';
import { transcribeSpeech } from '../forensics/speech';
import { SyncOfflineError } from '../sync';
import { newId, now } from '../util';
import { clientInfo, type ApiContext } from './context';

/** Review conversations with the assistant, and its runs. */
export function chatMethods(ctx: ApiContext): Pick<Api, 'setChatModel' | 'listChats' | 'createChat' | 'getChat' | 'sendMessage' | 'cancelRun' | 'notifyTyping'> {
  const { deps, store, secrets, audit, evidence, db, runs, remote, share, FRESH_MS, chatsFetchedAt, emit, me, projectFor, publicIpFor, connectorFor, saveAssistantDocument, search, freeze, transcribe, speech, modelFor, profileById } = ctx;
  return {
    async setChatModel(chatId, modelProfileId, modelId) {
      const meta = store.chatMeta(chatId);
      const { member } = projectFor(meta.projectId, true);
      if (remote() && meta.createdBy !== member.id) throw new Error('Only the person who started this session can change its model.');
      if (runs.has(chatId)) throw new Error('Wait for the current answer to finish before changing the model.');
      const profile = modelFor(modelProfileId, modelId);
      const override = profile.model !== profileById(modelProfileId).model ? profile.model : undefined;
      if (meta.modelProfileId === modelProfileId && meta.modelId === override) return;
      meta.modelProfileId = modelProfileId;
      meta.modelLabel = `${profile.name} · ${profile.model}`;
      if (override) meta.modelId = override;
      else delete meta.modelId;
      store.save();
      share.queueChat(chatId);
      audit.append({
        actor: member.id, projectId: meta.projectId, action: 'chat.model',
        detail: { chatId, profile: profile.name, model: profile.model, endpoint: profile.baseUrl ?? 'default', access: accessOf(profile) },
      });
    },

    async listChats(projectId) {
      projectFor(projectId, false);
      // Whether each is running comes from here, so a screen that was closed and reopened still shows it.
      const mine = db.chats.filter((c) => c.projectId === projectId).map((c) => ({ ...c, running: runs.has(c.id) }));
      let theirs: ChatMeta[] = [];
      if (remote()) {
        try {
          const local = new Set(mine.map((c) => c.id));
          const kept = deps.refresh === 'background' ? share.keptChats(projectId) : null;
          if (kept) {
            // Shown from what was fetched last; the list is fetched again behind it, and the screen told if it differs.
            if (Date.now() - (chatsFetchedAt.get(projectId) ?? 0) > FRESH_MS) {
              chatsFetchedAt.set(projectId, Date.now());
              void share.listChats(projectId).then((now) => { if (JSON.stringify(now) !== JSON.stringify(kept)) deps.changed?.(); }, () => {});
            }
            theirs = kept.filter((c) => !local.has(c.id));
          } else {
            chatsFetchedAt.set(projectId, Date.now());
            theirs = (await share.listChats(projectId)).filter((c) => !local.has(c.id));
          }
        } catch (err) {
          if (!(err instanceof SyncOfflineError)) throw err; // offline: show this computer's conversations only
        }
      }
      return [...mine, ...theirs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async createChat(projectId, modelProfileId, modelId) {
      const { member } = projectFor(projectId, true);
      const profile = modelFor(modelProfileId, modelId);
      const chat: ChatMeta = {
        id: newId('chat'), projectId, title: 'New session', createdAt: now(), createdBy: member.id, modelProfileId,
        modelLabel: `${profile.name} · ${profile.model}`,
        ...(profile.model !== profileById(modelProfileId).model ? { modelId: profile.model } : {}),
      };
      db.chats.push(chat);
      store.save();
      share.queueChat(chat.id);
      audit.append({
        actor: member.id, projectId, action: 'chat.create',
        detail: { chatId: chat.id, profile: profile.name, model: profile.model, endpoint: profile.baseUrl ?? 'default' },
      });
      return chat;
    },

    async getChat(chatId) {
      if (!db.chats.some((c) => c.id === chatId)) {
        // A teammate's conversation: read-only, fetched from the server and decrypted here.
        if (!remote()) throw new Error('That session no longer exists.');
        const shared = await share.getChat(chatId);
        projectFor(shared.projectId, false);
        return shared;
      }
      const chat = store.loadChat(chatId);
      projectFor(chat.projectId, false);
      // Provider-native content can be large and is of no use to the renderer.
      return { ...chat, turns: chat.turns.map((t) => (t.role === 'assistant' ? { ...t, raw: undefined } : t)) };
    },

    async sendMessage(chatId, text, opts) {
      if (!db.chats.some((c) => c.id === chatId)) throw new Error('Only the person who started this session can add to it.');
      const chat = store.loadChat(chatId);
      const { project, member } = projectFor(chat.projectId, true);
      if (remote() && chat.createdBy !== member.id) throw new Error('Only the person who started this session can add to it.');
      if (runs.has(chatId)) throw new Error('The assistant is still answering in this session. Wait for it to finish, or stop it.');
      if (project.sources.length === 0) throw new Error('Add a folder under Sources before starting a session.');
      const profile = modelFor(chat.modelProfileId, chat.modelId);
      if (!deps.modelProviderFor && missingKey({ ...profile, hasKey: secrets.has(modelKeyName(profile.id)) })) {
        // Said before anything is sent, instead of leaving the endpoint to refuse the request.
        throw new Error(`${profile.name} has no API key saved on this computer. Add it under Settings › AI models, then send again.`);
      }
      const provider = deps.modelProviderFor?.(profile) ?? createModelProvider(profile, secrets);
      const controller = new AbortController();
      runs.set(chatId, controller);
      const access = {
        user: { id: member.id, name: member.name },
        model: { profile: profile.name, model: profile.model, endpoint: profile.baseUrl ?? 'api.anthropic.com', access: accessOf(profile) },
        // Looked up at most every ten minutes (see publicIp.ts). A review that is entirely on this
        // computer, local model and local folders, makes no outside request, so it is skipped there.
        client: {
          ...(deps.clientInfo ?? clientInfo)(),
          publicIp: await publicIpFor(profile, project),
          // On a team server: the address the server says this computer last called from.
          ...(remote() && share.seenFrom() ? { serverSeenIp: share.seenFrom()! } : {}),
        },
      };
      const loadImage = (ref: ImageRef) => evidenceImage(evidence, evidence.get(ref.evidenceId, project.id), ref, deps.prepareImage);
      const tools = createTools({
        project, chatId, memberId: member.id, modelLabel: `${profile.name} / ${profile.model}`,
        store, evidence, audit, connectorFor, loadImage, access, search,
        ...(deps.freeze ? { freeze: (rec: EvidenceRecord) => freeze(rec, `agent:${member.id}`) } : {}),
        // The assistant's one write: a new Markdown file, recorded here and then added to the app's own
        // folder by the same create-only code that saves every other copy (connectors/derived.ts).
        saveDocument: async ({ title, markdown, basedOn }) => saveAssistantDocument(basedOn, title, markdown, member.id, `${profile.name} / ${profile.model}`, chatId),
        ...(deps.speech ? { transcribeSpeech: (rec: EvidenceRecord, language: string) => speech(rec, `agent:${member.id}`, language, controller.signal) } : {}),
        transcribe: (rec: EvidenceRecord) => transcribe(rec, `agent:${member.id}`, {
          profile, provider, chatId, signal: controller.signal,
          client: { clientIp: access.client.ip, clientHost: access.client.host, clientPublicIp: access.client.publicIp ?? null },
        }),
      });
      if (share.isShared(project.id)) share.publishLive(project.id, { kind: 'start', chatId, text });
      // Runs in the background; progress reaches the renderer as events.
      void runAgentTurn({
        chat, project, profile, provider, tools, userText: text, memberId: member.id,
        store, audit, signal: controller.signal, emit, loadImage, client: access.client, nameWithModel: true, reviewer: db.settings.reviewer,
        // The level is fitted to what this model takes, so the request and the audit log say what was actually asked.
        thinking: opts?.thinking && THINKING_ORDER.includes(opts.thinking) ? fitThinking(profile, opts.thinking) : undefined,
      })
        .then(() => emit({ chatId, type: 'done' }))
        .catch((err: unknown) => {
          if (controller.signal.aborted) {
            emit({ chatId, type: 'done' });
            return;
          }
          const message = describeModelError(err);
          audit.append({ actor: `agent:${member.id}`, projectId: project.id, action: 'model.error', detail: { chatId, message } });
          emit({ chatId, type: 'error', message });
        })
        .finally(() => {
          runs.delete(chatId);
          // Nothing read for this step stays on disk once no review is running.
          if (runs.size === 0) evidence.releaseWorkingCopies();
          share.queueChat(chatId, true);
        });
    },

    async cancelRun(chatId) {
      const run = runs.get(chatId);
      if (!run) return;
      run.abort();
      audit.append({ actor: me().id, projectId: store.chatMeta(chatId).projectId, action: 'chat.cancel', detail: { chatId } });
    },

    async notifyTyping(projectId, chatId) {
      projectFor(projectId, true);
      if (share.isShared(projectId) && db.chats.some((c) => c.id === chatId && c.projectId === projectId)) {
        share.publishLive(projectId, { kind: 'typing', chatId });
      }
    },
  };
}

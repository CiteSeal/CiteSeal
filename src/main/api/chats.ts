import { errorText } from '../../shared/text';
import type {
  Api,
  Chat,
  ChatMeta,
  Connection,
  EvidenceRecord,
  ImageRef,
  ModelProfile,
  Project,
  ProjectModels,
  QueuedMessage,
  Source,
  Thinking,
} from '../../shared/types';
import { LOCK_RENEW_MS, QUEUE_FALLBACK_MS } from '../../../server/protocol/limits.ts';
import { aroundDerived } from '../connectors/derived';
import { type Connector, createConnector } from '../connectors';
import type { ModelProvider } from '../models/types';
import { BUILT_IN_CLOUD, endpointsForConnection, type OAuthEndpoints, TokenManager } from '../oauth';
import { MemorySecretStore } from '../secrets';
import type { SessionSettings } from '../sharedChats';
import type { Store } from '../store';
import { SyncHttpError } from '../sync';
import { accessOf, fitThinking, missingKey, modelLabel, modelOf } from '../../shared/providers';
import { THINKING_ORDER } from '../../shared/types';
import { contextUse, inProcessRunner } from '../agent/loop';
import { sessionMarks, type SessionMarks, unreadFromMarks } from '../gaps';
import { liveStepForScreen, turnsForScreen } from './screenCopy';
import { localHost } from '../agent/host';
import { createTools } from '../agent/tools';
import { THIS_COMPUTER } from '../agent/tools/define';
import { createModelProvider, describeModelError, modelKeyName } from '../models';
import { evidenceImage } from '../forensics/images';
import { formatFromOcr } from '../forensics/format';
import { lookAt } from '../agent/look';
import { seesPictures } from '../../shared/vision';
import { SyncOfflineError } from '../sync';
import { newId, now } from '../util';
import { clientInfo, tokenKey, type ApiContext } from './context';

/** The longest name a session can be given. */
const MAX_TITLE = 120;
/** How often watched shared sessions are looked at when the server's notices may have been missed. */
const SHARED_POLL_MS = 10_000;
/** While notices are arriving, only every this many looks is made: a net under a missed notice, once a minute. */
const NOTICE_BACKSTOP_EVERY = 6;

/** What a shared session's turn runs with, in place of this computer's own copy and settings. */
interface SharedTurn {
  chat: Chat;
  profile: ModelProfile;
  provider: ModelProvider;
  project: Project;
  connectorFor(connectionId: string): Connector;
  store: Store;
  /** Called once the turn has ended, finished or stopped. */
  onEnd(stopped: boolean): Promise<void>;
}

/** Review conversations with the assistant, and its runs. */
export function chatMethods(
  ctx: Pick<ApiContext, 'deps' | 'liveSteps' | 'store' | 'secrets' | 'audit' | 'evidence' | 'db' | 'runs' | 'emit'> & {
    team: Pick<ApiContext['team'], 'remote' | 'share' | 'FRESH_MS' | 'chatsFetchedAt'>;
    access: Pick<ApiContext['access'], 'me' | 'projectFor'>;
    models: Pick<ApiContext['models'], 'publicIpFor' | 'modelFor' | 'profileById'>;
    storage: Pick<ApiContext['storage'], 'connectorFor' | 'saveAssistantDocument' | 'search'>;
    transcripts: Pick<ApiContext['transcripts'], 'freeze' | 'transcribe' | 'scanLines'>;
    speechWork: Pick<ApiContext['speechWork'], 'speech' | 'speechState'>;
  },
): Pick<
  Api,
  | 'setChatModel'
  | 'unreadPassages'
  | 'backupReader'
  | 'setBackupReader'
  | 'setProjectModels'
  | 'listChats'
  | 'createChat'
  | 'getChat'
  | 'sendMessage'
  | 'cancelRun'
  | 'listQueued'
  | 'liveStep'
  | 'answerHelper'
  | 'removeQueued'
  | 'resumeQueue'
  | 'notifyTyping'
  | 'setChatShared'
  | 'renameChat'
  | 'setChatArchived'
  | 'watchChat'
> {
  const { deps, store, secrets, audit, evidence, db, runs, emit } = ctx;
  const { remote, share, FRESH_MS, chatsFetchedAt } = ctx.team;
  const { me, projectFor } = ctx.access;
  const { connectorFor, saveAssistantDocument, search } = ctx.storage;
  const { publicIpFor, modelFor, profileById } = ctx.models;
  /** Each session's withheld passages and readings, with the turns they were worked out from (see unreadPassages). */
  const marksKept = new Map<string, { version: string; marks: SessionMarks }>();
  /** Helpers' questions waiting on the reviewer, by question id. */
  const helperQuestions = new Map<string, { chatId: string; answer(text: string): void }>();
  const { freeze, transcribe, scanLines } = ctx.transcripts;
  const { speech, speechState } = ctx.speechWork;
  /** How full a session is for its model, for the screen. Left out when its model is no longer set up here. */
  const contextOf = (chat: Chat): { context?: Chat['context'] } => {
    try {
      return {
        context: contextUse(
          chat,
          store.project(chat.projectId),
          modelFor(chat.modelProfileId, chat.modelId),
          db.settings.contextModels,
          db.settings.reviewer,
        ),
      };
    } catch {
      return {};
    }
  };
  /**
   * Messages sent while the assistant is answering, per session, in order. Kept for as long as the app
   * runs; each goes out when the answer before it has finished. A stopped answer pauses the queue.
   */
  const queues = new Map<string, QueuedMessage[]>();
  const queueOf = (chatId: string) => queues.get(chatId) ?? [];
  const setQueue = (chatId: string, queue: QueuedMessage[]) => {
    if (queue.length === 0) queues.delete(chatId);
    else queues.set(chatId, queue);
    emit({ chatId, type: 'queue', queue });
  };
  /** Send the next waiting message, if there is one and nothing is running. A refusal is told to the screen and stops the queue. */
  const sendNext = (chatId: string) => {
    if (runs.has(chatId)) return;
    const [next, ...rest] = queueOf(chatId);
    if (!next) return;
    setQueue(chatId, rest);
    startRun(chatId, next.text, next.thinking).catch((err: unknown) => {
      setQueue(chatId, [next, ...queueOf(chatId)]);
      emit({ chatId, type: 'error', message: errorText(err) });
    });
  };

  /**
   * Run one message through the assistant. A shared session's turn comes with what it runs with:
   * the conversation as read from the server, the session's own model and cloud sign-ins, and a
   * store that saves each step to the server under the lock.
   */
  const startRun = async (chatId: string, text: string, thinking: Thinking | undefined, shared?: SharedTurn) => {
    const chat = shared?.chat ?? store.loadChat(chatId);
    const own = projectFor(chat.projectId, true);
    const member = own.member;
    const project = shared?.project ?? own.project;
    if (!shared && remote() && chat.createdBy !== member.id)
      throw new Error('Only the person who started this session can add to it.');
    if (project.sources.length === 0) throw new Error('Add a folder under Sources before starting a session.');
    const opts = { thinking };
    const profile = shared?.profile ?? modelFor(chat.modelProfileId, chat.modelId);
    if (
      !shared &&
      !deps.modelProviderFor &&
      missingKey({ ...profile, hasKey: secrets.has(modelKeyName(profile.id)) })
    ) {
      // Said before anything is sent, instead of leaving the endpoint to refuse the request.
      throw new Error(
        `${profile.name} has no API key saved on this computer. Add it under Settings › AI models, then send again.`,
      );
    }
    const provider = shared?.provider ?? deps.modelProviderFor?.(profile) ?? createModelProvider(profile, secrets);
    // The project's backup reader on this computer reads what this model's provider refuses. Not for a shared
    // session's turn: its model is the session's own, and model profiles are per computer.
    const choices = shared ? undefined : db.settings.projectModels?.[project.id];
    /** A project's choice of a provider's model, when its profile is still set up here and it is not this session's. */
    const chosen = (profileId: string | undefined, modelId: string | undefined): ModelProfile | undefined => {
      if (!profileId || !db.settings.modelProfiles.some((p) => p.id === profileId)) return undefined;
      const picked = modelFor(profileId, modelId);
      return picked.id === profile.id && picked.model === profile.model ? undefined : picked;
    };
    const backupId = shared ? undefined : db.settings.backupReaders?.[project.id];
    const backupProfile = chosen(backupId, choices?.backupModelId);
    const backupProvider =
      backupProfile && !missingKey({ ...backupProfile, hasKey: secrets.has(modelKeyName(backupProfile.id)) })
        ? (deps.modelProviderFor?.(backupProfile) ?? createModelProvider(backupProfile, secrets))
        : undefined;
    // The project's choices on this computer: a model that looks at pictures for a session whose own model cannot, and
    // what a transcript is made from. Not for a shared session's turn, for the same reason as the backup reader.
    const sees = seesPictures(profile, db.settings.visionModels) === true;
    const visionProfile = sees ? undefined : chosen(choices?.vision, choices?.visionModelId);
    const visionProvider =
      visionProfile && !missingKey({ ...visionProfile, hasKey: secrets.has(modelKeyName(visionProfile.id)) })
        ? (deps.modelProviderFor?.(visionProfile) ?? createModelProvider(visionProfile, secrets))
        : undefined;
    const controller = new AbortController();
    runs.set(chatId, controller);
    const access = {
      user: { id: member.id, name: member.name },
      model: modelOf(profile),
      // Looked up at most every ten minutes (see publicIp.ts). A review that is entirely on this
      // computer, local model and local folders, makes no outside request, so it is skipped there.
      client: {
        ...(deps.clientInfo ?? clientInfo)(),
        publicIp: await publicIpFor(profile, project),
        // On a team server: the address the server says this computer last called from.
        ...(remote() && share.seenFrom() ? { serverSeenIp: share.seenFrom()! } : {}),
      },
    };
    const loadImage = (ref: ImageRef) =>
      evidenceImage(evidence, evidence.get(ref.evidenceId, project.id), ref, deps.prepareImage);
    /** The project's model that sees looks at a picture for this session's model, which does not; logged as any call. */
    const look =
      visionProfile && visionProvider
        ? async (ref: ImageRef, label: string, asked: string) => {
            const about = {
              chatId,
              purpose: 'look',
              profile: visionProfile.name,
              model: visionProfile.model,
              endpoint: visionProfile.baseUrl ?? 'api.anthropic.com',
              access: accessOf(visionProfile),
              picturesSent: [ref.evidenceId],
              ...(ref.page ? { page: ref.page } : {}),
            };
            const actor = `agent:${member.id}`;
            const image = await loadImage(ref);
            audit.append({ actor, projectId: project.id, action: 'model.request', detail: about });
            try {
              const seen = await lookAt(visionProvider, image, ref, label, asked, controller.signal);
              audit.append({
                actor,
                projectId: project.id,
                action: 'model.response',
                detail: { ...about, servedModel: seen.servedModel, chars: seen.text.length },
              });
              return { model: visionProfile.name, text: seen.text };
            } catch (err) {
              const why = describeModelError(err);
              audit.append({ actor, projectId: project.id, action: 'model.error', detail: { ...about, message: why } });
              throw new Error(`${visionProfile.name} could not look at the picture for this session: ${why}`, {
                cause: err,
              });
            }
          }
        : undefined;
    const tools = createTools({
      project,
      chatId,
      memberId: member.id,
      modelLabel: `${profile.name} / ${profile.model}`,
      store: shared?.store ?? store,
      evidence,
      audit,
      connectorFor: shared?.connectorFor ?? connectorFor,
      loadImage,
      ...(look ? { look } : {}),
      access,
      search,
      ...(deps.freeze ? { freeze: (rec: EvidenceRecord) => freeze(rec, `agent:${member.id}`) } : {}),
      // The assistant's one write: a new Markdown file, recorded here and then added to the app's own
      // folder by the same create-only code that saves every other copy (connectors/derived.ts).
      saveDocument: async ({ title, markdown, basedOn, checked }) =>
        saveAssistantDocument(
          basedOn,
          title,
          markdown,
          member.id,
          `${profile.name} / ${profile.model}`,
          chatId,
          checked,
        ),
      ...(deps.speech
        ? {
            transcribeSpeech: (rec: EvidenceRecord, language: string, on: string) =>
              speech(rec, `agent:${member.id}`, language, controller.signal, {
                profileId: on === THIS_COMPUTER ? undefined : on,
              }),
            speechPlaces: () => {
              const s = speechState();
              return {
                thisComputer: { ready: s.ready, model: s.label, downloadBytes: s.bytes, source: s.source },
                servers: s.hosts.map((h) => ({ id: h.profileId, name: h.name, host: h.host, model: h.label })),
              };
            },
          }
        : {}),
      // Made the way the project says: from the text read by OCR, by the session's model, or from page pictures, by
      // the session's model when it sees and otherwise by the project's model that looks at pictures.
      transcribe: (rec: EvidenceRecord) => {
        const run = {
          chatId,
          signal: controller.signal,
          client: {
            clientIp: access.client.ip,
            clientHost: access.client.host,
            clientPublicIp: access.client.publicIp ?? null,
          },
        };
        if ((choices?.transcribeFrom ?? 'ocr') === 'ocr')
          return formatFromOcr({ evidence, audit, scanLines, render: deps.freeze }, rec, `agent:${member.id}`, {
            ...run,
            profile,
            provider,
          });
        if (!sees && !(visionProfile && visionProvider))
          throw new Error(
            `${profile.name} does not read pictures, and this project has no model set to look at pictures for it. Choose one under Project settings › Models, in the project's ⋯ menu, or have transcripts made from the text read by OCR.`,
          );
        return transcribe(rec, `agent:${member.id}`, {
          ...run,
          ...(sees ? { profile, provider } : { profile: visionProfile!, provider: visionProvider! }),
        });
      },
    });
    if (share.isShared(project.id)) share.publishLive(project.id, { kind: 'start', chatId, text });
    // Runs in the background; progress reaches the renderer as events.
    emit({ chatId, type: 'started', text, by: member.id });
    // The loop sees the app only through this host, and is sent only plain data (agent/host.ts), so it can
    // later run in a process of its own. The runner here answers in this process.
    const turnStore = shared?.store ?? store;
    const host = localHost({
      store: turnStore,
      audit,
      tools,
      emit,
      loadImage,
      chatId,
      askReviewer: (q) => new Promise((answer) => helperQuestions.set(q.id, { chatId: q.chatId, answer })),
    });
    const run = inProcessRunner((p) =>
      backupProvider && p.id === backupProfile?.id ? backupProvider : provider,
    ).start(
      {
        chat,
        project,
        profile,
        ...(backupProvider ? { backup: backupProfile } : {}),
        tools: tools.map((t) => t.spec),
        userText: text,
        memberId: member.id,
        client: access.client,
        nameWithModel: true,
        reviewer: db.settings.reviewer,
        contextModels: turnStore.db.settings.contextModels,
        otherTitles: turnStore.db.chats
          .filter((c) => c.projectId === project.id && c.id !== chatId)
          .map((c) => c.title),
        // The level is fitted to what this model takes, so the request and the audit log say what was actually asked.
        thinking:
          opts.thinking && THINKING_ORDER.includes(opts.thinking) ? fitThinking(profile, opts.thinking) : undefined,
      },
      host,
    );
    controller.signal.addEventListener('abort', () =>
      run.cancel(typeof controller.signal.reason === 'string' ? controller.signal.reason : undefined),
    );
    void run.done
      .then(() => emit({ chatId, type: 'done' }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          emit({ chatId, type: 'done' });
          return;
        }
        const message = describeModelError(err);
        audit.append({
          actor: `agent:${member.id}`,
          projectId: project.id,
          action: 'model.error',
          detail: { chatId, message },
        });
        emit({ chatId, type: 'error', message });
      })
      .finally(() => {
        runs.delete(chatId);
        for (const [id, q] of helperQuestions) if (q.chatId === chatId) helperQuestions.delete(id);
        // Nothing read for this step stays on disk once no review is running.
        if (runs.size === 0) evidence.releaseWorkingCopies();
        if (shared) {
          void shared.onEnd(controller.signal.aborted);
          return;
        }
        share.queueChat(chatId, true);
        // A stopped answer pauses the queue; a finished or failed one lets the next message go.
        if (!controller.signal.aborted) setTimeout(() => sendNext(chatId), 0);
      });
  };

  // ---------- sessions shared with the project's owners and reviewers ----------
  // Every message goes into the session's queue on the server. Whoever's app holds the session's lock
  // runs one queued message, saving each step to the server under the lock, then gives the lock up.
  // A message is its sender's app to run; after 30 seconds any writer's app watching it may.

  const sharedChats = () => share.sharedChats;
  /** Sessions this app is running a turn of right now, as the lock holder. */
  const holding = new Set<string>();
  /** Shared sessions this app keeps an eye on: those it has sent to, and the one on screen. */
  const watched = new Map<string, { projectId: string; open: boolean }>();
  const LOCK_BUDGET_MS = 30_000;
  const FALLBACK_MS = QUEUE_FALLBACK_MS;
  let poll: ReturnType<typeof setInterval> | null = null;

  /** What this computer would run the session with: its model, API key and cloud sign-ins. */
  const settingsFrom = (meta: Pick<ChatMeta, 'modelProfileId' | 'modelId'>, project: Project): SessionSettings => {
    const profile = modelFor(meta.modelProfileId, meta.modelId);
    const storage: SessionSettings['storage'] = {};
    for (const source of project.sources) {
      const conn = db.connections.find((c) => c.id === source.connectionId);
      const tokens = conn && conn.provider !== 'local' ? secrets.get(tokenKey(conn.id)) : null;
      if (!conn || !tokens) continue;
      const endpoints = endpointsForConnection(
        { ...conn, provider: conn.provider as never },
        db.settings.cloud,
        secrets,
        deps.builtInCloud ?? BUILT_IN_CLOUD,
      );
      // The folder as the starter's own account sees it: a shared Dropbox folder may be elsewhere in theirs.
      storage[source.id] = { provider: conn.provider, tokens, endpoints, root: source.root };
    }
    const { id: _id, hasKey: _hasKey, ...rest } = profile;
    return { v: 1, profile: rest, apiKey: secrets.get(modelKeyName(profile.id)) ?? null, storage };
  };

  /** The model and the folders' connectors a shared session runs with, held in memory for this turn only. */
  const runWith = (chatId: string, project: Project, settings: SessionSettings) => {
    const profile: ModelProfile = { id: `shared:${chatId}`, ...settings.profile };
    const keys = new MemorySecretStore();
    if (settings.apiKey) keys.set(modelKeyName(profile.id), settings.apiKey);
    const provider: ModelProvider = deps.modelProviderFor?.(profile) ?? createModelProvider(profile, keys);
    const tokens = new MemorySecretStore();
    const managers = new Map<string, TokenManager>();
    const viaShared = (sourceId: string): Connector => {
      const s = settings.storage[sourceId];
      const conn = { id: `shared:${chatId}:${sourceId}`, provider: s.provider } as Connection;
      if (deps.connectorFor) return aroundDerived(deps.connectorFor(conn));
      let tm = managers.get(sourceId);
      if (!tm) {
        tokens.set(tokenKey(conn.id), s.tokens);
        managers.set(sourceId, (tm = new TokenManager(tokenKey(conn.id), tokens, () => s.endpoints as OAuthEndpoints)));
      }
      return aroundDerived(createConnector(s.provider as never, tm.getToken));
    };
    // A shared Dropbox folder this computer's own account has found is read with that account. Any other cloud
    // folder is read with the session's own sign-in, at the place the starter's account has it; folders on someone's
    // computer, as before.
    const ownPlace = (src: Source) => {
      const place = db.sourceRoots[src.id];
      return Boolean(src.anchor && place?.root && place.connectionId === src.connectionId && !src.unreachable);
    };
    const sources = project.sources.map((src) => {
      const s = settings.storage[src.id];
      if (!s || ownPlace(src)) return src;
      // Read with the starter's sign-in at the starter's place, which their account has: open, even if not from here.
      if (s.root === undefined) return { ...src, connectionId: `shared:${src.id}` };
      return { ...src, connectionId: `shared:${src.id}`, root: s.root, unreachable: undefined };
    });
    const connectorFor = (connectionId: string): Connector =>
      connectionId.startsWith('shared:')
        ? viaShared(connectionId.slice('shared:'.length))
        : ctx.storage.connectorFor(connectionId);
    return { profile, provider, connectorFor, project: { ...project, sources } };
  };

  const queuedView = (items: { id: string; text: string; queuedAt: string; thinking?: Thinking }[]): QueuedMessage[] =>
    items.map((i) => ({ id: i.id, text: i.text, at: i.queuedAt, ...(i.thinking ? { thinking: i.thinking } : {}) }));

  /**
   * Take the lock (waiting up to `budgetMs`), run the next queued message, save as it goes, and give
   * the lock up. Then look at the queue again, for whatever is next.
   */
  const runShared = async (chatId: string, projectId: string, budgetMs: number): Promise<void> => {
    if (holding.has(chatId) || runs.has(chatId)) return;
    holding.add(chatId);
    const sc = sharedChats();
    let token: string | null = null;
    let item: { id: string; deviceId: string; text: string; thinking?: Thinking } | null = null;
    try {
      const got = await sc.lock(chatId, budgetMs);
      if (!got) return;
      token = got.token;
      item = await sc.take(projectId, chatId, token);
      if (!item) return;
      let info = await sc.read(chatId);
      // Keep the key with the people who should have it: a new writer gets it, a lost one is shut out.
      await sc
        .shareKeyWithNewWriters(info)
        .catch((err: unknown) => console.warn('[shared chat] key not passed on', err));
      if (info.rekeyNeeded) {
        const current = sc.settingsOf(info);
        if (current) {
          await sc.rekey(info, current);
          info = await sc.read(chatId);
        }
      }
      let settings = sc.settingsOf(info);
      // A session started on this person's own phone has no settings: a phone holds no model. It runs with this
      // computer's model for the project, held in memory for this turn. Nothing is saved to the session's settings:
      // that would hand this computer's API key to every writer's computer in the project, which sharing a session
      // does only when its starter chooses to.
      if (!settings && !info.config && (await fromMyPhone(item.deviceId))) {
        settings = settingsFrom(phoneModel(projectId), projectFor(projectId, true).project);
      }
      if (!settings)
        throw new Error('This shared session has no model settings yet. Its starter sets them by sharing it.');
      const {
        profile,
        provider,
        connectorFor: readWith,
        project,
      } = runWith(chatId, projectFor(projectId, true).project, settings);
      const chat: Chat = {
        ...info.chat,
        modelProfileId: profile.id,
        modelLabel: `${profile.name} · ${modelLabel(profile, profile.model)}`,
      };
      const lockToken = token;
      let version = info.version;
      let saving: Promise<void> = Promise.resolve();
      let lost = false;
      const mine = db.chats.some((c) => c.id === chatId);
      // Every step the assistant saves goes to the server under the lock, in order, from the version last saved.
      const sharedStore = new Proxy(store, {
        get(target, prop, receiver) {
          if (prop !== 'saveChat') return Reflect.get(target, prop, receiver);
          return (c: Chat) => {
            if (mine) target.saveChat(c);
            const copy = JSON.parse(JSON.stringify(c)) as Chat;
            saving = saving.then(async () => {
              if (lost) return;
              try {
                version = await sc.save(copy, version, lockToken);
              } catch (err) {
                lost = true;
                runs
                  .get(chatId)
                  ?.abort(
                    `The shared session could not be saved to the workspace server (${errorText(err)}), so its turn was stopped.`,
                  );
                emit({ chatId, type: 'error', message: `This turn stopped: ${errorText(err)}` });
              }
            });
          };
        },
      }) as Store;
      const renew = setInterval(() => {
        sc.renew(chatId, lockToken).catch((err: unknown) => {
          if (err instanceof SyncHttpError && err.status === 409) {
            lost = true;
            runs.get(chatId)?.abort('Another computer took over this shared session, so its turn here was stopped.');
          }
        });
      }, LOCK_RENEW_MS);
      await new Promise<boolean>((resolve, reject) => {
        startRun(chatId, item!.text, item!.thinking, {
          chat,
          profile,
          provider,
          project,
          connectorFor: readWith,
          store: sharedStore,
          onEnd: async (stopped) => {
            clearInterval(renew);
            await saving;
            resolve(stopped);
          },
        }).catch((err: unknown) => {
          clearInterval(renew);
          reject(err);
        });
      });
      // Finished, or stopped by the person who sent it: either way this message has had its turn.
      if (!lost) await sc.done(chatId, item.id, lockToken);
      share.chatChanged(chatId);
    } catch (err) {
      emit({ chatId, type: 'error', message: errorText(err) });
    } finally {
      if (token)
        await sc.release(chatId, token).catch(() => {
          /* runs out on its own within a minute */
        });
      holding.delete(chatId);
    }
    if (item) void checkShared(chatId, projectId);
  };

  /** Look at a shared session's queue: show it, and run the next message if it is this app's to run. */
  const checkShared = async (chatId: string, projectId: string): Promise<void> => {
    if (holding.has(chatId) || runs.has(chatId)) return;
    let state: Awaited<ReturnType<ReturnType<typeof sharedChats>['queue']>>;
    try {
      state = await sharedChats().queue(projectId, chatId);
    } catch {
      return;
    }
    emit({ chatId, type: 'queue', queue: queuedView(state.items) });
    const head = state.items.find((i) => i.state === 'queued');
    const watching = watched.get(chatId);
    if (!head) {
      if (watching && !watching.open) watched.delete(chatId);
      return;
    }
    if (state.lock) return;
    const waited = Date.now() - Date.parse(head.queuedAt);
    if (head.memberId === me().id || (watching && waited >= FALLBACK_MS)) await runShared(chatId, projectId, 0);
  };

  const watch = (chatId: string, projectId: string, open = false) => {
    watched.set(chatId, { projectId, open: open || (watched.get(chatId)?.open ?? false) });
    if (!poll) {
      // Notices from the server are hints that can be missed, so watched sessions are also looked at every 10 seconds.
      // The server's notices say when a session's lock or queue changed; while they are arriving, looking is a net under a missed one.
      let turn = 0;
      poll = setInterval(() => {
        turn += 1;
        // While notices arrive, only every sixth look (once a minute) is made.
        if (share.noticesConnected() && turn % NOTICE_BACKSTOP_EVERY !== 0) return;
        for (const [id, w] of watched) void checkShared(id, w.projectId);
      }, SHARED_POLL_MS);
      poll.unref?.();
    }
  };
  /** A device of this person's own that CiteSeal Cloud lists as a phone or tablet. */
  const fromMyPhone = async (deviceId: string): Promise<boolean> => {
    const mine = (list: { deviceId: string; memberId: string }[]) =>
      list.some((d) => d.deviceId === deviceId && d.memberId === me().id);
    // A phone paired a moment ago may not be in the list kept from earlier.
    return mine(await share.mobile.devices()) || mine(await share.mobile.devices(true));
  };
  /** The model a session started on the phone runs with: the project's on this computer, or the default. */
  const phoneModel = (projectId: string) => {
    const chosen = db.settings.projectModels?.[projectId];
    const modelProfileId = chosen?.model ?? db.settings.defaultModelProfileId;
    if (!modelProfileId)
      throw new Error('A question was sent from your phone, but no AI model is set up on this computer to answer it.');
    return { modelProfileId, ...(chosen?.model && chosen.modelId ? { modelId: chosen.modelId } : {}) };
  };
  /** Whether this computer answers what this person sends from their phone: on by default once they have one. */
  const answeringPhone = async (): Promise<boolean> => {
    const set = db.settings.answerFromPhone;
    if (set !== undefined) return set;
    return (await share.mobile.devices()).some((d) => d.memberId === me().id);
  };
  /**
   * A session this app is not watching has a new message: when it was sent from this person's own phone, it is run
   * here at once, in the background, the window open or not. Who sent it is what the server authenticated.
   */
  const checkPhone = async (chatId: string, projectId: string): Promise<void> => {
    if (holding.has(chatId) || runs.has(chatId) || !(await answeringPhone())) return;
    let state: Awaited<ReturnType<ReturnType<typeof sharedChats>['queue']>>;
    try {
      state = await sharedChats().queue(projectId, chatId);
    } catch {
      return;
    }
    const head = state.items.find((i) => i.state === 'queued');
    if (!head || state.lock || head.memberId !== me().id || !(await fromMyPhone(head.deviceId))) return;
    await runShared(chatId, projectId, 0);
  };
  /**
   * A question asked on the phone while this computer was asleep or offline sent its notice then, and the notice is
   * not sent again. So each time notices start arriving, the queues of this person's shared sessions are looked at
   * once, and what their phone left waiting is run.
   */
  let sweeping = false;
  const sweepPhone = async (projectId: string | null): Promise<void> => {
    if (sweeping || !(await answeringPhone())) return;
    sweeping = true;
    try {
      const mine = db.projects.filter(
        (p) => (projectId === null || p.id === projectId) && p.memberIds.includes(me().id) && share.isShared(p.id),
      );
      for (const p of mine) {
        const listed = await share.listChats(p.id).catch(() => []);
        // Each runs on its own, so a long answer in one session does not hold up the others.
        for (const c of listed.filter((x) => x.shared && !watched.has(x.id)))
          void checkPhone(c.id, p.id).catch(() => {});
      }
    } finally {
      sweeping = false;
    }
  };
  share.setReadyHandler?.((projectId) => void sweepPhone(projectId).catch(() => {}));
  share.setChatNoticeHandler?.((projectId, chatId, change) => {
    if (watched.has(chatId)) void checkShared(chatId, projectId);
    else if (!change || change === 'queue') void checkPhone(chatId, projectId).catch(() => {});
  });

  /** A teammate's or one's own session, read from the server, when it is shared. */
  const sharedInfo = async (chatId: string) => {
    const local = db.chats.find((c) => c.id === chatId);
    if (local && !local.shared) return null;
    if (!remote()) return null;
    const info = await sharedChats().read(chatId);
    return info.shared ? info : null;
  };

  return {
    async setChatModel(chatId, modelProfileId, modelId) {
      const meta = store.chatMeta(chatId);
      const { member } = projectFor(meta.projectId, true);
      if (remote() && meta.createdBy !== member.id)
        throw new Error('Only the person who started this session can change its model.');
      if (runs.has(chatId)) throw new Error('Wait for the current answer to finish before changing the model.');
      const profile = modelFor(modelProfileId, modelId);
      const override = profile.model !== profileById(modelProfileId).model ? profile.model : undefined;
      if (meta.modelProfileId === modelProfileId && meta.modelId === override) return;
      meta.modelProfileId = modelProfileId;
      meta.modelLabel = `${profile.name} · ${modelLabel(profile, profile.model)}`;
      if (override) meta.modelId = override;
      else delete meta.modelId;
      store.save();
      share.queueChat(chatId);
      // A shared session runs with what its starter set: the new model goes to its settings too.
      if (meta.shared && remote()) {
        const info = await sharedChats().read(chatId);
        await sharedChats().saveSettings(info, settingsFrom(meta, projectFor(meta.projectId, true).project));
      }
      audit.append({
        actor: member.id,
        projectId: meta.projectId,
        action: 'chat.model',
        detail: {
          chatId,
          profile: profile.name,
          model: profile.model,
          endpoint: profile.baseUrl ?? 'default',
          access: accessOf(profile),
        },
      });
    },

    async unreadPassages(projectId) {
      projectFor(projectId, false);
      // This computer's own sessions: a teammate's are read where they ran. Each session is read only when it has
      // changed since it was last read for this: a project of long sessions otherwise parses every turn of every
      // one each time its Chronology or Findings opens.
      const marks = db.chats
        .filter((c) => c.projectId === projectId)
        .map((meta) => {
          const version = `${store.turnsVersion(meta.id)}|${meta.title}|${meta.modelLabel ?? ''}`;
          const kept = marksKept.get(meta.id);
          if (kept?.version === version) return kept.marks;
          const marks = sessionMarks({ meta, turns: store.loadChat(meta.id).turns });
          marksKept.set(meta.id, { version, marks });
          return marks;
        });
      return unreadFromMarks(marks);
    },

    async backupReader(projectId) {
      projectFor(projectId, false);
      return db.settings.backupReaders?.[projectId] ?? null;
    },

    async setBackupReader(projectId, modelProfileId) {
      const { project, member } = projectFor(projectId, true);
      const before = db.settings.backupReaders?.[projectId] ?? null;
      if (before === modelProfileId) return;
      const profile = modelProfileId ? profileById(modelProfileId) : null;
      const readers = { ...(db.settings.backupReaders ?? {}) };
      if (modelProfileId) readers[projectId] = modelProfileId;
      else delete readers[projectId];
      db.settings.backupReaders = readers;
      // Chosen here, it is the profile's own model.
      const kept = db.settings.projectModels?.[projectId];
      if (kept?.backupModelId) {
        const { backupModelId: _gone, ...rest } = kept;
        db.settings.projectModels = { ...db.settings.projectModels, [projectId]: rest };
      }
      store.save();
      audit.append({
        actor: member.id,
        projectId: project.id,
        action: 'project.backup_reader',
        detail: profile
          ? { profile: profile.name, model: profile.model, endpoint: profile.baseUrl ?? 'api.anthropic.com' }
          : { profile: null },
      });
    },

    async setProjectModels(projectId, patch) {
      const { project, member } = projectFor(projectId, true);
      const before: ProjectModels = db.settings.projectModels?.[projectId] ?? {};
      const next: ProjectModels = { ...before };
      const said: Record<string, unknown> = {};
      // Each choice is a profile and one of its provider's models; the profile's own model is kept as no model.
      const readers = { ...(db.settings.backupReaders ?? {}) };
      const current = {
        model: { profileId: before.model, model: before.modelId },
        vision: { profileId: before.vision, model: before.visionModelId },
        backup: { profileId: readers[projectId], model: before.backupModelId },
      };
      const modelKey = { model: 'modelId', vision: 'visionModelId', backup: 'backupModelId' } as const;
      for (const key of ['model', 'vision', 'backup'] as const) {
        const to = patch[key];
        if (to === undefined) continue;
        const p = to ? modelFor(to.profileId, to.model) : null;
        const own = p && p.model === profileById(p.id).model;
        const was = current[key];
        if ((p?.id ?? undefined) === was.profileId && (p && !own ? p.model : undefined) === was.model) continue;
        if (key === 'backup') {
          if (p) readers[projectId] = p.id;
          else delete readers[projectId];
        } else if (p) next[key] = p.id;
        else delete next[key];
        if (p && !own) next[modelKey[key]] = p.model;
        else delete next[modelKey[key]];
        said[key] = p ? { profile: p.name, model: p.model, endpoint: p.baseUrl ?? 'api.anthropic.com' } : null;
      }
      if (patch.transcribeFrom !== undefined && (patch.transcribeFrom ?? 'ocr') !== (before.transcribeFrom ?? 'ocr')) {
        if (patch.transcribeFrom === 'pictures') next.transcribeFrom = 'pictures';
        else delete next.transcribeFrom;
        said.transcribeFrom = patch.transcribeFrom ?? 'ocr';
      }
      if (Object.keys(said).length === 0) return;
      db.settings.backupReaders = readers;
      const all = { ...(db.settings.projectModels ?? {}) };
      if (Object.keys(next).length > 0) all[projectId] = next;
      else delete all[projectId];
      db.settings.projectModels = all;
      store.save();
      audit.append({ actor: member.id, projectId: project.id, action: 'project.models', detail: said });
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
              void share.listChats(projectId).then(
                (fresh) => {
                  if (JSON.stringify(fresh) !== JSON.stringify(kept)) deps.changed?.({ scope: 'chats', projectId });
                },
                () => {},
              );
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
        id: newId('chat'),
        projectId,
        title: 'New session',
        createdAt: now(),
        createdBy: member.id,
        modelProfileId,
        modelLabel: `${profile.name} · ${modelLabel(profile, profile.model)}`,
        ...(profile.model !== profileById(modelProfileId).model ? { modelId: profile.model } : {}),
      };
      db.chats.push(chat);
      store.save();
      share.queueChat(chat.id);
      audit.append({
        actor: member.id,
        projectId,
        action: 'chat.create',
        detail: {
          chatId: chat.id,
          profile: profile.name,
          model: profile.model,
          endpoint: profile.baseUrl ?? 'default',
        },
      });
      return chat;
    },

    async getChat(chatId) {
      if (!db.chats.some((c) => c.id === chatId)) {
        // A teammate's conversation: read-only, fetched from the server and decrypted here.
        if (!remote()) throw new Error('That session no longer exists.');
        const shared = await share.getChat(chatId);
        projectFor(shared.projectId, false);
        return { ...shared, turns: turnsForScreen(shared.turns) };
      }
      const meta = store.chatMeta(chatId);
      if (meta.shared && remote()) {
        // Teammates add to it too: the server's copy is the whole conversation.
        projectFor(meta.projectId, false);
        try {
          const whole = {
            ...(await share.getChat(chatId)),
            modelProfileId: meta.modelProfileId,
            ...(meta.modelId ? { modelId: meta.modelId } : {}),
            shared: true,
          };
          return { ...whole, turns: turnsForScreen(whole.turns), ...contextOf(whole) };
        } catch (err) {
          if (!(err instanceof SyncOfflineError)) throw err; // offline: this computer's copy, up to its last turn
        }
      }
      const chat = store.loadChat(chatId);
      projectFor(chat.projectId, false);
      return { ...chat, turns: turnsForScreen(chat.turns), ...contextOf(chat) };
    },

    async sendMessage(chatId, text, opts) {
      const shared = await sharedInfo(chatId);
      if (shared) {
        // Queued on the server, then this app tries for the lock for up to 30 seconds to run it.
        if (!shared.canWrite) throw new Error('Viewers cannot add to a review.');
        const projectId = shared.chat.projectId;
        projectFor(projectId, true);
        await sharedChats().enqueue(projectId, chatId, newId('msg'), text, opts?.thinking);
        watch(chatId, projectId);
        void checkShared(chatId, projectId).then(() => runShared(chatId, projectId, LOCK_BUDGET_MS));
        return { queued: true };
      }
      if (!db.chats.some((c) => c.id === chatId))
        throw new Error('Only the person who started this session can add to it.');
      const meta = store.chatMeta(chatId);
      const { member } = projectFor(meta.projectId, true);
      if (remote() && meta.createdBy !== member.id)
        throw new Error('Only the person who started this session can add to it.');
      // While the assistant answers, the message waits its turn, and so does any sent after a stop.
      if (runs.has(chatId) || queueOf(chatId).length > 0) {
        setQueue(chatId, [
          ...queueOf(chatId),
          { id: newId('msg'), text, at: now(), ...(opts?.thinking ? { thinking: opts.thinking } : {}) },
        ]);
        return { queued: true };
      }
      await startRun(chatId, text, opts?.thinking);
      return { queued: false };
    },

    async liveStep(chatId) {
      return liveStepForScreen(ctx.liveSteps.get(chatId));
    },

    async answerHelper(chatId, questionId, text) {
      const q = helperQuestions.get(questionId);
      if (!q || q.chatId !== chatId)
        throw new Error('That question has already been answered, or the answer was stopped.');
      projectFor(store.chatMeta(chatId).projectId, true);
      const reply = text.trim();
      if (!reply) throw new Error('Write an answer first.');
      helperQuestions.delete(questionId);
      q.answer(reply);
    },

    async listQueued(chatId) {
      const shared = await sharedInfo(chatId).catch(() => null);
      if (shared) return queuedView((await sharedChats().queue(shared.chat.projectId, chatId)).items);
      if (!db.chats.some((c) => c.id === chatId)) return [];
      projectFor(store.chatMeta(chatId).projectId, false);
      return queueOf(chatId);
    },

    async removeQueued(chatId, id) {
      if (await sharedInfo(chatId)) throw new Error('A message queued in a shared session stays in its queue.');
      projectFor(store.chatMeta(chatId).projectId, true);
      setQueue(
        chatId,
        queueOf(chatId).filter((m) => m.id !== id),
      );
    },

    async resumeQueue(chatId) {
      const shared = await sharedInfo(chatId);
      if (shared) return void runShared(chatId, shared.chat.projectId, LOCK_BUDGET_MS);
      projectFor(store.chatMeta(chatId).projectId, true);
      sendNext(chatId);
    },

    async setChatShared(chatId, on) {
      const meta = store.chatMeta(chatId);
      const { project, member } = projectFor(meta.projectId, true);
      if (!remote() || !share.isShared(project.id))
        throw new Error('Only a session in a project shared through a workspace server can be shared.');
      if (meta.createdBy !== member.id) throw new Error('Only the person who started this session can share it.');
      if (runs.has(chatId)) throw new Error('Wait for the current answer to finish before sharing this session.');
      // Its latest copy goes up first, so the first teammate to run it starts from everything said so far.
      await share.flush();
      if (!on) {
        // Back to this computer only: keep everything said while it was shared.
        const info = await sharedChats().read(chatId);
        store.saveChat({ ...store.loadChat(chatId), turns: info.chat.turns });
      }
      await sharedChats().setShared(chatId, on);
      if (on) {
        const info = await sharedChats().read(chatId);
        await sharedChats().saveSettings(info, settingsFrom(meta, project));
      }
      meta.shared = on;
      store.save();
      audit.append({
        actor: member.id,
        projectId: project.id,
        action: on ? 'chat.share' : 'chat.unshare',
        detail: { chatId },
      });
    },

    async renameChat(chatId, title) {
      const meta = store.chatMeta(chatId);
      const { member } = projectFor(meta.projectId, true);
      if (meta.createdBy !== member.id) throw new Error('Only the person who started this session can rename it.');
      if (meta.shared) throw new Error('Stop sharing this session before renaming it.');
      if (runs.has(chatId)) throw new Error('Wait for the current answer to finish before renaming this session.');
      const name = title.replace(/\s+/g, ' ').trim();
      if (!name) throw new Error('Give the session a name.');
      if (name.length > MAX_TITLE) throw new Error(`Keep the name to ${MAX_TITLE} characters or fewer.`);
      if (name === meta.title) return;
      const from = meta.title;
      meta.title = name;
      store.save();
      share.queueChat(chatId);
      audit.append({
        actor: member.id,
        projectId: meta.projectId,
        action: 'chat.rename',
        detail: { chatId, from, to: name },
      });
    },

    async setChatArchived(chatId, archived) {
      const meta = store.chatMeta(chatId);
      const { member } = projectFor(meta.projectId, true);
      if (meta.createdBy !== member.id) throw new Error('Only the person who started this session can archive it.');
      if (runs.has(chatId)) throw new Error('Wait for the current answer to finish before archiving this session.');
      if (Boolean(meta.archived) === archived) return;
      if (archived) meta.archived = true;
      else delete meta.archived;
      store.save();
      share.queueChat(chatId);
      audit.append({
        actor: member.id,
        projectId: meta.projectId,
        action: archived ? 'chat.archive' : 'chat.unarchive',
        detail: { chatId, title: meta.title },
      });
    },

    async watchChat(chatId, open) {
      if (!open) {
        const w = watched.get(chatId);
        if (w) w.open = false;
        return;
      }
      const shared = await sharedInfo(chatId).catch(() => null);
      if (!shared) return;
      watch(chatId, shared.chat.projectId, true);
      await checkShared(chatId, shared.chat.projectId);
    },

    async cancelRun(chatId) {
      const run = runs.get(chatId);
      if (!run) return;
      run.abort('The reviewer stopped the assistant.');
      audit.append({
        actor: me().id,
        projectId: store.chatMeta(chatId).projectId,
        action: 'chat.cancel',
        detail: { chatId },
      });
    },

    async notifyTyping(projectId, chatId) {
      projectFor(projectId, true);
      if (share.isShared(projectId) && db.chats.some((c) => c.id === chatId && c.projectId === projectId)) {
        share.publishLive(projectId, { kind: 'typing', chatId });
      }
    },
  };
}

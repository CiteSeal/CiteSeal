import fs from 'node:fs';
import type { SaveChatBody } from '../../../server/protocol/wire.ts';
import path from 'node:path';
import type { RemoteChat, RemoteChatHead } from '../../../server/protocol/wire.ts';
import type { Chat, ChatMeta } from '../../shared/types';
import { decrypt, encrypt } from '../e2e';
import type { Store } from '../store';
import { type SyncClient, SyncHttpError } from '../sync';
import type { ShareCore } from './core';

/**
 * Conversations on the workspace server: this person's copied there, encrypted, as they grow, and
 * teammates' fetched and kept here to read. (A session opened to other writers is saved by whoever
 * holds its lock instead: ../sharedChats.ts.)
 */
export function createChatCopies(deps: { core: ShareCore; store: Store; sync: SyncClient; dir: string }) {
  const { store, sync, dir } = deps;
  const { serial, projectKey, isShared } = deps.core;
  const db = store.db;

  const headContext = (projectId: string, chatId: string) => `chat-head|${projectId}|${chatId}`;
  const bodyContext = (projectId: string, chatId: string) => `chat-body|${projectId}|${chatId}`;

  /** Called each time a conversation has been copied to the server, so teammates can be told to fetch it. */
  let onChatSaved: ((chatId: string, final: boolean) => void) | null = null;

  /** Conversations whose review has ended: the next copy sent is the complete one. */
  const finished = new Set<string>();

  const flushChatsOnce = async (): Promise<void> => {
    for (const id of [...db.dirtyChats]) {
      // Taken off the list before it is read, so a change made while this copy is on its way queues another.
      db.dirtyChats = db.dirtyChats.filter((x) => x !== id);
      const final = finished.delete(id);
      const meta = db.chats.find((c) => c.id === id);
      const key = meta && projectKey(meta.projectId);
      // A shared session is saved by whoever holds its lock, as it runs (sharedChats.save), not copied from here.
      if (meta && key && sync.signedIn && !meta.shared) {
        const chat = store.loadChat(id);
        const head = {
          title: chat.title,
          createdAt: chat.createdAt,
          createdBy: chat.createdBy,
          modelLabel: chat.modelLabel ?? '',
          ...(chat.archived ? { archived: true } : {}),
        };
        // Provider-native content (reasoning blocks) is only meaningful to the endpoint that produced it.
        const turns = chat.turns.map((t) => (t.role === 'assistant' ? { ...t, raw: undefined } : t));
        try {
          await sync.request('PUT', `/chats/${id}`, {
            projectId: meta.projectId,
            head: encrypt(key, JSON.stringify(head), headContext(meta.projectId, id)),
            body: encrypt(key, JSON.stringify({ turns }), bodyContext(meta.projectId, id)),
          } satisfies SaveChatBody);
          onChatSaved?.(id, final);
        } catch (err) {
          if (!(err instanceof SyncHttpError) || err.status === 401 || err.status >= 500) {
            // Offline or a server fault: put it back and try again later.
            if (!db.dirtyChats.includes(id)) db.dirtyChats.push(id);
            if (final) finished.add(id);
            store.save();
            throw err;
          }
        }
      }
      store.save();
    }
  };

  /** Queue a conversation to be copied to the server. `final` marks the copy made after its review has ended. */
  const queueChat = (chatId: string, final = false): void => {
    const meta = db.chats.find((c) => c.id === chatId);
    if (!meta || !isShared(meta.projectId)) return;
    if (final) finished.add(chatId);
    if (!db.dirtyChats.includes(chatId)) db.dirtyChats.push(chatId);
    store.save();
    void serial(flushChatsOnce).catch(() => {
      /* offline: sent on the next refresh */
    });
  };

  // Teammates' conversations are kept here once fetched. The list says when each was last saved, so
  // one is fetched again only when that has changed; a conversation can be megabytes long.
  const chatDir = path.join(dir, 'chats');
  fs.mkdirSync(chatDir, { recursive: true });
  const chatFile = (chatId: string) => path.join(chatDir, `${chatId.replace(/[^\w-]/g, '_')}.json`);
  /** When the server last saw each conversation saved, as far as this computer knows. Dropped when a teammate's computer says it has just saved more. */
  const chatStamps = new Map<string, string>();
  const chatLists = new Map<string, ChatMeta[]>();

  /** Teammates' conversations in a project, read-only. */
  const listChats = async (projectId: string): Promise<ChatMeta[]> => {
    const key = projectKey(projectId);
    if (!key) return [];
    const rows = await serial(() => sync.request<RemoteChatHead[]>('GET', `/projects/${projectId}/chats`));
    const out: ChatMeta[] = [];
    for (const r of rows) {
      if (r.updatedAt) chatStamps.set(r.id, r.updatedAt);
      try {
        const head = JSON.parse(decrypt(key, r.head, headContext(projectId, r.id)).toString('utf8')) as {
          title: string;
          createdAt: string;
          modelLabel: string;
          archived?: boolean;
        };
        // Who started it is what the server authenticated.
        out.push({
          id: r.id,
          projectId,
          title: head.title,
          createdAt: head.createdAt,
          createdBy: r.memberId,
          modelProfileId: '',
          modelLabel: head.modelLabel,
          ...(r.shared ? { shared: true } : {}),
          ...(head.archived ? { archived: true } : {}),
        });
      } catch (err) {
        console.debug('[share] chat not readable with this project key: left out', err);
      }
    }
    chatLists.set(projectId, out);
    return out;
  };

  const getChat = async (chatId: string): Promise<Chat> => {
    const stamp = chatStamps.get(chatId);
    if (stamp) {
      try {
        const kept = JSON.parse(fs.readFileSync(chatFile(chatId), 'utf8')) as { updatedAt: string; chat: Chat };
        // Only for a project this computer can still read.
        if (kept.updatedAt === stamp && projectKey(kept.chat.projectId)) return kept.chat;
      } catch {
        /* not kept yet, or unreadable: fetch it */
      }
    }
    const r = await serial(() => sync.request<RemoteChat>('GET', `/chats/${chatId}`));
    const key = projectKey(r.projectId);
    if (!key) throw new Error("This computer does not have the key for that session's project.");
    const head = JSON.parse(decrypt(key, r.head, headContext(r.projectId, r.id)).toString('utf8')) as {
      title: string;
      createdAt: string;
      modelLabel: string;
      archived?: boolean;
    };
    const body = JSON.parse(decrypt(key, r.body, bodyContext(r.projectId, r.id)).toString('utf8')) as {
      turns: Chat['turns'];
    };
    const chat: Chat = {
      id: r.id,
      projectId: r.projectId,
      title: head.title,
      createdAt: head.createdAt,
      createdBy: r.memberId,
      modelProfileId: '',
      modelLabel: head.modelLabel,
      ...(head.archived ? { archived: true } : {}),
      turns: body.turns,
    };
    if (r.updatedAt) {
      chatStamps.set(chatId, r.updatedAt);
      try {
        fs.writeFileSync(chatFile(chatId), JSON.stringify({ updatedAt: r.updatedAt, chat }));
      } catch {
        /* not kept: it is fetched again next time */
      }
    }
    return chat;
  };

  return {
    flushChatsOnce,
    queueChat,
    listChats,
    getChat,
    setSavedHandler(handler: (chatId: string, final: boolean) => void): void {
      onChatSaved = handler;
    },
    /** The list of teammates' conversations as last fetched, if it has been. */
    keptChats: (projectId: string): ChatMeta[] | null => chatLists.get(projectId) ?? null,
    /** A teammate's computer has just saved more of this conversation: what is kept here is out of date. */
    chatChanged(chatId: string): void {
      chatStamps.delete(chatId);
    },
  };
}

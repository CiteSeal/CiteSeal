import { z } from 'zod';
import {
  MAX_CHAT_CHARS,
  MAX_CHAT_HEAD_CHARS,
  MAX_CONFIG_CHARS,
  MAX_ENTRIES_PER_FETCH,
  MAX_ENTRIES_PER_REQUEST,
  MAX_ENTRY_CHARS,
  MAX_LIVE_CHARS,
  MAX_NAME_CHARS,
  MAX_QUEUED_CHARS,
  MAX_TOKEN_CHARS,
} from './limits.ts';

/**
 * What goes over the wire, route by route. Requests are schemas: a server parses with them, and a
 * desktop builds its request bodies to their input types. Answers are types only; the desktop
 * trusts their shape and checks what matters (signatures, the chain) itself.
 */

export type Role = 'owner' | 'reviewer' | 'viewer';
export const role = z.enum(['owner', 'reviewer', 'viewer']);

/** A public key, base64 DER. */
export const publicKey = z.string().min(40).max(400);
export const blob = (max: number) => z.string().min(1).max(max);
/** A key wrapped for one computer, signed by the computer that wrapped it. */
export const wrappedKey = z.object({ deviceId: z.string(), wrapped: blob(2000), sig: blob(200) });
export type WrappedKey = z.infer<typeof wrappedKey>;
/** A wrapped key as the server hands it back. */
export interface HeldKey {
  wrapped: string;
  wrappedBy: string;
  sig: string;
}

/**
 * What a refusal carries besides its words, for a desktop that has to act on it. The words are for
 * people and may change; a desktop decides on the code.
 * - stale_key: the session key the request was made with has been replaced. Read the session again.
 */
export type ErrorCode = 'stale_key';
/** The body of every refusal. */
export interface ErrorBody {
  error: string;
  code?: ErrorCode;
}

// ---------- GET /info, POST /join, POST /join/sso ----------

export interface ServerInfo {
  service: string;
  protocol: number;
  /** The oldest protocol the server still speaks. Absent on servers that speak only `protocol`. */
  protocolMin?: number;
  team: string | null;
  sso: { issuer: string; clientId: string } | null;
  /** Set when the server offers one stream of change notices per computer (GET /events). Absent on servers that do not. */
  events?: number;
}

export const joinKeys = z.object({ signPub: publicKey, dhPub: publicKey });
export type JoinKeys = z.infer<typeof joinKeys>;
export const joinRequest = joinKeys.extend({
  invite: z.string().min(20).max(200),
  name: z.string().trim().max(MAX_NAME_CHARS).optional(),
});
export const joinSsoRequest = joinKeys.extend({ idToken: z.string().min(20) });
export interface Joined {
  memberId: string;
  deviceId: string;
  name: string;
  role: Role;
  team: string;
}

// ---------- members, computers and invites ----------

/** GET /me */
export interface Principal {
  memberId: string;
  deviceId: string;
  teamId: string;
  role: Role;
  name: string;
}

export interface RemoteDevice {
  id: string;
  signPub: string;
  dhPub: string;
  createdAt: string;
}
/** One row of GET /members. */
export interface RemoteMember {
  id: string;
  name: string;
  email: string;
  role: Role;
  status: 'active' | 'invited';
  devices: RemoteDevice[];
}

/** POST /invites: a new member, or (memberId) another computer for an existing one. */
export const inviteRequest = z.union([
  z.object({ memberId: z.string() }),
  z.object({ name: z.string().trim().min(1).max(MAX_NAME_CHARS), email: z.email().optional(), role }),
]);
export interface InviteAnswer {
  memberId: string;
  link: string;
  expiresAt: string;
}

/** PATCH /members/:id */
export const memberPatch = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_CHARS).optional(),
  role: role.optional(),
});

// ---------- projects and their keys ----------

/** One row of GET /projects. */
export interface RemoteProject {
  id: string;
  createdBy: string;
  createdAt: string;
  memberIds: string[];
  /** The project key wrapped for the calling computer, if it has been given one. */
  key: HeldKey | null;
  devicesWithKey: string[];
  headSeq: number;
}
/** GET /sync */
export interface SyncAnswer {
  members: RemoteMember[];
  projects: RemoteProject[];
}
/** GET /usage. A limit of null is no limit. */
export interface Usage {
  entries: number;
  chatBytes?: number;
  maxEntriesPerRequest?: number;
  limits: { entries: number | null; chatBytes?: number | null; projects: number | null };
}

/** POST /projects */
export const createProjectRequest = z.object({
  id: z.string().regex(/^proj_[0-9a-f]{8,40}$/),
  keys: z.array(wrappedKey).min(1).max(50),
});
/** PUT /projects/:id/members */
export const projectMembersRequest = z.object({
  memberIds: z.array(z.string()).min(1).max(500),
  keys: z.array(wrappedKey).max(500).default([]),
});
/** POST /projects/:id/keys */
export const projectKeysRequest = z.object({ keys: z.array(wrappedKey).min(1).max(500) });

// ---------- the encrypted log ----------

export const entryIn = z.object({ id: z.string().min(8).max(120), ciphertext: blob(MAX_ENTRY_CHARS), sig: blob(200) });
/** POST /projects/:id/entries. `max` is the server's own limit when it allows more than the protocol's default. */
export const postEntriesRequest = (max = MAX_ENTRIES_PER_REQUEST) =>
  z.object({ entries: z.array(entryIn).min(1).max(max) });
export interface PostEntriesAnswer {
  results: { id: string; seq: number; hash: string; duplicate: boolean }[];
}

/** GET /projects/:id/entries */
export const entriesQuery = z.object({
  after: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(MAX_ENTRIES_PER_FETCH).default(MAX_ENTRIES_PER_REQUEST),
});
export interface RemoteEntry {
  seq: number;
  id: string;
  deviceId: string;
  memberId: string;
  ciphertext: string;
  sig: string;
  receivedAt: string;
  prevHash: string;
  hash: string;
}
/** `seenFrom` is the address the server sees the caller at. */
export interface EntriesAnswer {
  seenFrom: string | null;
  entries: RemoteEntry[];
}

// ---------- live messages (server-sent events at GET /projects/:id/live) ----------

/** POST /projects/:id/live */
export const liveRequest = z.object({ ciphertext: blob(MAX_LIVE_CHARS) });
/** The data of a "live" event. */
export interface LiveMessage {
  deviceId: string;
  memberId: string;
  ciphertext: string;
  at: string;
}
/**
 * What GET /events sends a computer, as server-sent events named by `type`: hints that something
 * changed, with ids only. A notice may be missed or repeated, so nothing is taken from it; the
 * computer fetches the truth as always.
 * - project.head: a project the computer's member is in has new log entries, up to `headSeq`.
 * - chat.updated: a conversation in such a project was saved again.
 * - team.changed: members, computers, projects or keys changed. It says no more than that.
 *
 * Where the server gives `events: 2` the stream also carries, for the projects the computer's member
 * is in, what GET /projects/:id/live carries for one: "live" events (a LiveMessage and its `projectId`)
 * and "chat" events (a ChatNotice and its `projectId`).
 */
export type EventNotice =
  | { type: 'project.head'; projectId: string; headSeq: number }
  | { type: 'chat.updated'; projectId: string; chatId: string }
  | { type: 'team.changed' };

/**
 * The data of a "provider" event on GET /events, sent to owners' and reviewers' computers: the
 * workspace's AI provider setup changed ('setup'), or an offer came or went ('offer'). Never content.
 */
export interface ProviderNotice {
  kind: 'provider';
  change: 'setup' | 'offer';
  at: string;
}

/** The data of a "chat" event: which session changed, and in what. Never content. */
export interface ChatNotice {
  kind: 'chat';
  chatId: string;
  change: 'lock' | 'queue' | 'settings';
  at: string;
}

// ---------- conversations and shared sessions ----------

/** PUT /chats/:id */
export const saveChatRequest = z.object({
  projectId: z.string(),
  head: blob(MAX_CHAT_HEAD_CHARS),
  body: blob(MAX_CHAT_CHARS),
  /** The version this save was made from. Refused when someone has saved since. */
  version: z.number().int().min(0).optional(),
  lockToken: z.string().max(MAX_TOKEN_CHARS).optional(),
});
export interface SaveChatAnswer {
  ok: true;
  version: number;
}
/** PATCH /chats/:id */
export const shareChatRequest = z.object({ shared: z.boolean() });

/** One row of GET /projects/:id/chats. */
export interface RemoteChatHead {
  id: string;
  memberId: string;
  head: string;
  updatedAt?: string;
  shared?: boolean;
}
export interface LockView {
  memberId: string;
  deviceId: string;
  acquiredAt: string;
  expiresAt: string;
}
/** GET /chats/:id. The fields after `lock` are given to owners and reviewers only. */
export interface RemoteChat {
  id: string;
  projectId: string;
  memberId: string;
  head: string;
  body: string;
  updatedAt?: string;
  shared: boolean;
  version: number;
  canWrite: boolean;
  lock: LockView | null;
  config?: string | null;
  configVersion?: number;
  keyEpoch?: number;
  rekeyNeeded?: boolean;
  key?: HeldKey | null;
  /** Computers that already hold this epoch's key. */
  keyHolders?: string[];
}

/** PUT /chats/:id/keys. A higher epoch is a new key, and the settings encrypted with it come in the same request. */
export const chatKeysRequest = z.object({
  epoch: z.number().int().min(1),
  keys: z.array(wrappedKey).min(1).max(500),
  config: blob(MAX_CONFIG_CHARS).optional(),
  configVersion: z.number().int().min(0).optional(),
});
/** PUT /chats/:id/config. `version` is the configVersion last read; `epoch` the session key the settings are encrypted with. */
export const chatConfigRequest = z.object({
  config: blob(MAX_CONFIG_CHARS),
  version: z.number().int().min(0),
  epoch: z.number().int().min(1),
});

/** POST /chats/:id/lock */
export const lockRequest = z.object({ waitMs: z.number().int().min(0).optional() });
export interface LockGranted {
  token: string;
  acquiredAt: string;
  expiresAt: string;
  leaseMs: number;
}
/** The body of everything done under a lock: renew, release, take, done. */
export const lockTokenRequest = z.object({ token: z.string().max(MAX_TOKEN_CHARS) });

/** POST /chats/:id/messages. The app may name the message, so one sent again after a dropped connection is kept once. */
export const queueMessageRequest = z.object({
  id: z
    .string()
    .regex(/^msg_[A-Za-z0-9_-]{8,64}$/)
    .optional(),
  body: blob(MAX_QUEUED_CHARS),
});
export interface RemoteQueueItem {
  id: string;
  seq: number;
  memberId: string;
  deviceId: string;
  body: string;
  state: 'queued' | 'taken';
  createdAt?: string;
  queuedAt: string;
  takenAt?: string | null;
}
/** GET /chats/:id/queue */
export interface QueueAnswer {
  lock: LockView | null;
  items: RemoteQueueItem[];
}
/** POST /chats/:id/queue/take */
export interface TakeAnswer {
  item: RemoteQueueItem | null;
}

// ---------- the workspace's AI provider setup ----------

/** An offer as an owner sees it in GET /provider. `key` is the offer key wrapped (unsigned) for this computer. */
export interface ProviderOfferView {
  id: string;
  createdBy: string;
  createdAt: string;
  config: string;
  key: string | null;
}
/**
 * GET /provider, for owners and reviewers. With no setup yet: `config` null and `keyEpoch` 0.
 * `offer` (the newest one) is shown to owners only.
 */
export interface RemoteProvider {
  teamId: string;
  config: string | null;
  configVersion: number;
  keyEpoch: number;
  rekeyNeeded: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
  key: HeldKey | null;
  /** Computers that already hold this epoch's key. */
  keyHolders: string[];
  offer?: ProviderOfferView | null;
}
/**
 * PUT /provider/keys. The same epoch adds wraps. The next epoch is a new key (owners only): it carries
 * the setup encrypted with it, is wrapped for the caller's computer, and may accept an offer.
 */
export const providerKeysRequest = z.object({
  epoch: z.number().int().min(1),
  keys: z.array(wrappedKey).min(1).max(500),
  config: blob(MAX_CONFIG_CHARS).optional(),
  configVersion: z.number().int().min(0).optional(),
  acceptOffer: z.string().max(100).optional(),
});
/** PUT /provider/config (owners). `version` is the configVersion last read; `epoch` the key it is encrypted with. */
export const providerConfigRequest = z.object({
  config: blob(MAX_CONFIG_CHARS),
  version: z.number().int().min(0),
  epoch: z.number().int().min(1),
});

// ---------- request bodies, as a desktop writes them ----------
// `satisfies` one of these where a request is made, and a body the server would refuse does not compile.

export type JoinBody = z.input<typeof joinRequest>;
export type JoinSsoBody = z.input<typeof joinSsoRequest>;
export type InviteBody = z.input<typeof inviteRequest>;
export type MemberPatchBody = z.input<typeof memberPatch>;
export type CreateProjectBody = z.input<typeof createProjectRequest>;
export type ProjectMembersBody = z.input<typeof projectMembersRequest>;
export type ProjectKeysBody = z.input<typeof projectKeysRequest>;
export type PostEntriesBody = z.input<ReturnType<typeof postEntriesRequest>>;
export type LiveBody = z.input<typeof liveRequest>;
export type SaveChatBody = z.input<typeof saveChatRequest>;
export type ShareChatBody = z.input<typeof shareChatRequest>;
export type ChatKeysBody = z.input<typeof chatKeysRequest>;
export type ChatConfigBody = z.input<typeof chatConfigRequest>;
export type ProviderKeysBody = z.input<typeof providerKeysRequest>;
export type ProviderConfigBody = z.input<typeof providerConfigRequest>;
export type LockBody = z.input<typeof lockRequest>;
export type LockTokenBody = z.input<typeof lockTokenRequest>;
export type QueueMessageBody = z.input<typeof queueMessageRequest>;

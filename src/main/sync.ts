import type { AuditEntry, CloudEntry, CloudProvider, Member, Role, SyncConfig } from '../shared/types';
import { authorize, type OAuthEndpoints, tokenRequest } from './oauth';
import type { SecretStore } from './secrets';
import type { OutboxEvent, Store } from './store';

const TOKEN_KEY = 'sync:tokens';
const SCOPE = 'openid profile email offline_access';

/** The server answered, and said no. */
export class SyncHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
/** The server (or the identity provider) could not be reached at all. */
export class SyncOfflineError extends Error {}

export interface RemoteSource {
  id: string;
  provider: CloudProvider;
  root: CloudEntry | null;
  addedBy: string;
  addedAt: string;
}
export interface RemoteProject {
  id: string;
  name: string;
  description: string;
  createdBy: string;
  createdAt: string;
  memberIds: string[];
  sources: RemoteSource[];
}
export interface RemoteSnapshot {
  me: { id: string; name: string; email: string; role: Role };
  members: Member[];
  projects: RemoteProject[];
}

interface StoredTokens {
  idToken: string;
  refreshToken?: string;
  /** Epoch ms at which the ID token expires. */
  expiresAt: number;
}

// Mirrors the server's list of actions a client may report (server/src/app.ts).
const FORWARDED = /^(chat|model|agent|evidence|finding|connection|app|export)\.[a-z_]+$/;

// Written by the server itself when the record is created or reviewed there.
const SERVER_RECORDED = new Set(['finding.record', 'finding.review']);

function idTokenExpiry(idToken: string): number {
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8')) as { exp?: number };
    if (typeof payload.exp === 'number') return payload.exp * 1000;
  } catch { /* fall through */ }
  throw new Error('The identity provider returned a sign-in token that could not be read.');
}

/** Sign-in to a workspace server, authenticated requests to it, and the outgoing audit queue. */
export class SyncClient {
  private refreshing: Promise<string> | null = null;
  private flushing: Promise<void> | null = null;

  constructor(
    private readonly store: Store,
    private readonly secrets: SecretStore,
    private readonly fetchFn: typeof fetch = (url, init) => fetch(url, init),
  ) {}

  get config(): SyncConfig {
    return this.store.db.settings.sync;
  }

  get configured(): boolean {
    const c = this.config;
    return Boolean(c.serverUrl && c.issuer && c.clientId);
  }

  get signedIn(): boolean {
    return this.configured && this.secrets.has(TOKEN_KEY);
  }

  private async net(url: string, init?: RequestInit): Promise<Response> {
    try {
      return await this.fetchFn(url, init);
    } catch (err) {
      throw new SyncOfflineError(`Could not reach ${new URL(url).host}: ${(err as Error).message}`);
    }
  }

  private async endpoints(): Promise<OAuthEndpoints> {
    const issuer = this.config.issuer.replace(/\/+$/, '');
    const res = await this.net(`${issuer}/.well-known/openid-configuration`);
    if (!res.ok) throw new Error(`The identity provider at ${issuer} did not return its sign-in configuration (${res.status}).`);
    const doc = (await res.json()) as { authorization_endpoint?: string; token_endpoint?: string };
    if (!doc.authorization_endpoint || !doc.token_endpoint) throw new Error('The identity provider\'s configuration is incomplete.');
    return { authorize: doc.authorization_endpoint, token: doc.token_endpoint, scope: SCOPE, clientId: this.config.clientId };
  }

  private saveTokens(idToken: string, refreshToken: string | undefined): void {
    const tokens: StoredTokens = { idToken, refreshToken, expiresAt: idTokenExpiry(idToken) };
    this.secrets.set(TOKEN_KEY, JSON.stringify(tokens));
  }

  async signIn(openUrl: (url: string) => Promise<void> | void): Promise<void> {
    if (!this.configured) throw new Error('Enter the server URL, issuer and client ID first.');
    const tokens = await authorize(await this.endpoints(), openUrl);
    if (!tokens.idToken) throw new Error('The identity provider did not return an ID token. Check that the app registration allows the openid scope.');
    this.saveTokens(tokens.idToken, tokens.refreshToken);
  }

  signOut(): void {
    this.secrets.delete(TOKEN_KEY);
  }

  private async idToken(): Promise<string> {
    const raw = this.secrets.get(TOKEN_KEY);
    if (!raw) throw new SyncHttpError(401, 'Not signed in to the workspace server.');
    const tokens = JSON.parse(raw) as StoredTokens;
    if (tokens.expiresAt - Date.now() > 60_000) return tokens.idToken;
    if (!tokens.refreshToken) throw new SyncHttpError(401, 'Your sign-in has expired. Sign in again in Settings.');
    this.refreshing ??= (async () => {
      const ep = await this.endpoints();
      let fresh;
      try {
        fresh = await tokenRequest(ep, { grant_type: 'refresh_token', refresh_token: tokens.refreshToken!, scope: SCOPE });
      } catch (err) {
        if (err instanceof TypeError) throw new SyncOfflineError('Could not reach the identity provider to renew the sign-in.');
        throw new SyncHttpError(401, 'Your sign-in has expired. Sign in again in Settings.');
      }
      if (!fresh.idToken) throw new SyncHttpError(401, 'Your sign-in has expired. Sign in again in Settings.');
      this.saveTokens(fresh.idToken, fresh.refreshToken ?? tokens.refreshToken);
      return fresh.idToken;
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await this.idToken();
    const res = await this.net(`${this.config.serverUrl.replace(/\/+$/, '')}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch { /* non-JSON error body */ }
    if (!res.ok) {
      const message = (json as { error?: string } | null)?.error ?? `The workspace server returned ${res.status}.`;
      throw new SyncHttpError(res.status, message);
    }
    return json as T;
  }

  async pull(): Promise<RemoteSnapshot> {
    const [me, members, projects] = await Promise.all([
      this.request<RemoteSnapshot['me']>('GET', '/me'),
      this.request<Member[]>('GET', '/members'),
      this.request<RemoteProject[]>('GET', '/projects'),
    ]);
    return { me, members, projects };
  }

  // ---------- outgoing audit events ----------

  /** Queue a locally recorded audit entry for the server, if it is one clients may report. */
  enqueue(entry: AuditEntry): void {
    if (!this.signedIn || !FORWARDED.test(entry.action) || SERVER_RECORDED.has(entry.action)) return;
    const db = this.store.db;
    db.outbox.push({
      // Stable across retries, so the server can drop duplicates.
      id: `${db.deviceId}-${entry.seq}`,
      projectId: entry.projectId,
      action: entry.action,
      detail: { ...entry.detail, device: db.deviceId, localSeq: entry.seq, localHash: entry.hash },
      agent: entry.actor.startsWith('agent:'),
      clientTs: entry.ts,
    });
    this.store.save();
    void this.flush();
  }

  /** Send queued events in order. Safe to call at any time; overlapping calls share one run. */
  flush(): Promise<void> {
    this.flushing ??= this.flushOnce()
      .catch(() => { /* offline or signed out: the queue is kept and retried on the next call */ })
      .finally(() => { this.flushing = null; });
    return this.flushing;
  }

  private async flushOnce(): Promise<void> {
    const db = this.store.db;
    while (this.signedIn && db.outbox.length > 0) {
      const batch = db.outbox.slice(0, 100);
      const accepted = new Set<string>();
      try {
        await this.request('POST', '/audit/events', { events: batch });
        for (const ev of batch) accepted.add(ev.id);
      } catch (err) {
        if (!(err instanceof SyncHttpError) || err.status === 401 || err.status >= 500) throw err;
        // One event in the batch was refused (for example its project is no longer shared with this
        // user). Send them singly so the rest still land, and set the refused ones aside.
        for (const ev of batch) {
          try {
            await this.request('POST', '/audit/events', { events: [ev] });
          } catch (inner) {
            if (!(inner instanceof SyncHttpError) || inner.status === 401 || inner.status >= 500) throw inner;
            this.rejected.push({ event: ev, reason: inner.message });
          }
          accepted.add(ev.id);
        }
      }
      db.outbox = db.outbox.filter((ev) => !accepted.has(ev.id));
      this.store.save();
    }
  }

  /** Events the server refused for good. They remain in the local audit log. */
  readonly rejected: { event: OutboxEvent; reason: string }[] = [];
}

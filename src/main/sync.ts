import { errorText } from '../shared/text';
import { CLOUD_HOST, slugProblem } from '../shared/brand';
import type { JoinBody, JoinSsoBody } from '../../server/protocol/wire.ts';
import type { CloudWorkspaceInput } from '../shared/types';
import { deviceAuthorization } from '../../server/protocol/formats.ts';
import { LIVE_IDLE_MS, REQUEST_TIMEOUT_MS, speaksWith, TRANSFER_TIMEOUT_MS } from '../../server/protocol/limits.ts';
import type { ErrorBody, ErrorCode, Joined, ServerInfo } from '../../server/protocol/wire.ts';
import { type DeviceKeys, deviceIdOf, generateDeviceKeys, requestSigningInput, sign } from './e2e';
import { authorize, type OAuthEndpoints } from './oauth';
import type { SecretStore } from './secrets';
import type { Store } from './store';

const KEYS = 'sync:device';
const SESSION = 'sync:session';
/** The key to the AI provider setup an invite link came with, kept until the setup is taken in. */
const INVITE_SETUP_KEY = 'sync:invite-setup-key';
const SCOPE = 'openid profile email';

/** The server answered, and said no. */
export class SyncHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** What the server said the refusal is, where the app has to act on it. */
    readonly code?: ErrorCode,
    /** True when the server gave no reason of its own: the answer of a server that has no such route. */
    readonly bare = false,
  ) {
    super(message);
  }
}
/** The server (or the identity provider) could not be reached at all. */
export class SyncOfflineError extends Error {}

export interface Session {
  serverUrl: string;
  memberId: string;
  deviceId: string;
  team: string;
}

export type { ServerInfo };

/**
 * Splits an invite link into the server address and the one-time token. The address is everything
 * before the final "/join": "https://host/join#token" gives "https://host", and a server that keeps
 * each workspace at a path, "https://host/acme/join#token", gives "https://host/acme". Requests are
 * sent to that address plus the route, and signed over the route alone.
 *
 * A link for a new CiteSeal Cloud workspace may also carry, after a ".", the key to the AI provider
 * setup that came with it ("#token.key"). The key is made in the browser of whoever created the
 * workspace and is never sent to the server; only the setup encrypted with it is stored there.
 */
export function parseInviteLink(link: string): { serverUrl: string; token: string; setupKey?: Buffer } {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    throw new Error('That is not an invite link. Paste the whole link you were sent, starting with https://');
  }
  const [token = '', key, ...rest] = url.hash.replace(/^#/, '').split('.');
  if (!/^[\w-]{20,}$/.test(token))
    throw new Error('The invite link is missing its last part (after the #). Copy the whole link again.');
  let setupKey: Buffer | undefined;
  if (key !== undefined || rest.length > 0) {
    setupKey = /^[\w-]{43}$/.test(key ?? '') && rest.length === 0 ? Buffer.from(key!, 'base64url') : undefined;
    if (setupKey?.length !== 32)
      throw new Error('The end of the invite link (after the ".") is cut short or changed. Copy the whole link again.');
  }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('The server must use https:// (http:// is accepted only for a server on this computer).');
  }
  const at = /^(.*)\/join\/*$/.exec(url.pathname);
  return { serverUrl: `${url.origin}${(at?.[1] ?? '').replace(/\/+$/, '')}`, token, ...(setupKey ? { setupKey } : {}) };
}

/**
 * This computer's identity on a workspace server, and requests signed with it.
 * There is no password or session token: the server knows this computer's
 * public key and every request carries a signature made with the private one.
 */
export class SyncClient {
  constructor(
    private readonly store: Store,
    private readonly secrets: SecretStore,
    private readonly fetchFn: typeof fetch = (url, init) => fetch(url, init),
    /** Where CiteSeal Cloud is. Replaced in tests. */
    private readonly cloudUrl = `https://${CLOUD_HOST}`,
  ) {}

  /** Created the first time it is needed; the private halves never leave this computer. */
  keys(): DeviceKeys {
    const stored = this.secrets.get(KEYS);
    if (stored) return JSON.parse(stored) as DeviceKeys;
    const fresh = generateDeviceKeys();
    this.secrets.set(KEYS, JSON.stringify(fresh));
    return fresh;
  }

  get deviceId(): string {
    const k = this.keys();
    return deviceIdOf(k.signPublic, k.dhPublic);
  }

  get session(): Session | null {
    const raw = this.secrets.get(SESSION);
    return raw ? (JSON.parse(raw) as Session) : null;
  }

  get signedIn(): boolean {
    return this.secrets.has(SESSION);
  }

  /**
   * One request. A server that takes the connection and then says nothing is treated like one that
   * cannot be reached, after `timeoutMs`; a stream that is meant to stay open passes none.
   */
  private async net(url: string, init?: RequestInit, timeoutMs: number | null = REQUEST_TIMEOUT_MS): Promise<Response> {
    const limit = timeoutMs === null ? null : AbortSignal.timeout(timeoutMs);
    const signal = limit && init?.signal ? AbortSignal.any([limit, init.signal]) : (limit ?? init?.signal ?? undefined);
    try {
      return await this.fetchFn(url, { ...init, signal });
    } catch (err) {
      if (limit?.aborted)
        throw new SyncOfflineError(
          `${new URL(url).host} did not answer within ${Math.round(timeoutMs! / 1000)} seconds.`,
        );
      throw new SyncOfflineError(`Could not reach ${new URL(url).host}: ${errorText(err)}`);
    }
  }

  private async read<T>(res: Response): Promise<T> {
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON error body */
    }
    if (!res.ok) {
      const said = json as Partial<ErrorBody> | null;
      throw new SyncHttpError(
        res.status,
        said?.error ?? `The workspace server returned ${res.status}.`,
        said?.code,
        !said?.error,
      );
    }
    return json as T;
  }

  private async open<T>(serverUrl: string, method: string, path: string, body?: unknown): Promise<T> {
    return this.read<T>(
      await this.net(`${serverUrl}${path}`, {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
        body: body !== undefined ? JSON.stringify(body) : undefined,
      }),
    );
  }

  async info(serverUrl: string): Promise<ServerInfo> {
    const info = await this.open<ServerInfo>(serverUrl, 'GET', '/info');
    if (info?.service !== 'citeseal') throw new Error('That address is not a CiteSeal server.');
    if (!speaksWith(info))
      throw new Error(
        'That server and this app are different versions and cannot work together. Update whichever is older.',
      );
    return info;
  }

  private start(serverUrl: string, joined: Joined): Session {
    const session: Session = { serverUrl, memberId: joined.memberId, deviceId: joined.deviceId, team: joined.team };
    this.secrets.set(SESSION, JSON.stringify(session));
    this.store.db.settings.sync = { serverUrl };
    this.store.save();
    return session;
  }

  /** Join with a one-time invite link. `name` is used if the person who invited you did not give one. */
  async join(link: string, name: string): Promise<Session> {
    const { serverUrl, token, setupKey } = parseInviteLink(link);
    await this.info(serverUrl);
    const k = this.keys();
    const joined = await this.open<Joined>(serverUrl, 'POST', '/join', {
      invite: token,
      name: name.trim() || undefined,
      signPub: k.signPublic,
      dhPub: k.dhPublic,
    } satisfies JoinBody);
    const session = this.start(serverUrl, joined);
    if (setupKey) this.secrets.set(INVITE_SETUP_KEY, JSON.stringify({ serverUrl, key: setupKey.toString('base64') }));
    else this.secrets.delete(INVITE_SETUP_KEY);
    return session;
  }

  /** The key to the AI provider setup the invite link for this server came with, if it has not been taken in yet. */
  inviteSetupKey(): Buffer | null {
    const raw = this.secrets.get(INVITE_SETUP_KEY);
    if (!raw) return null;
    const held = JSON.parse(raw) as { serverUrl: string; key: string };
    return held.serverUrl === this.session?.serverUrl ? Buffer.from(held.key, 'base64') : null;
  }

  forgetInviteSetupKey(): void {
    this.secrets.delete(INVITE_SETUP_KEY);
  }

  /** Join by signing in with the organization's identity provider, where the server offers that. */
  async joinSso(serverUrl: string, openUrl: (url: string) => Promise<void> | void): Promise<Session> {
    const base = serverUrl.trim().replace(/\/+$/, '');
    const info = await this.info(base);
    if (!info.sso) throw new Error('This server does not offer single sign-on. Ask an owner for an invite link.');
    const issuer = info.sso.issuer.replace(/\/+$/, '');
    const res = await this.net(`${issuer}/.well-known/openid-configuration`);
    if (!res.ok)
      throw new Error(`The identity provider at ${issuer} did not return its sign-in configuration (${res.status}).`);
    const doc = (await res.json()) as { authorization_endpoint?: string; token_endpoint?: string };
    if (!doc.authorization_endpoint || !doc.token_endpoint)
      throw new Error("The identity provider's configuration is incomplete.");
    const endpoints: OAuthEndpoints = {
      authorize: doc.authorization_endpoint,
      token: doc.token_endpoint,
      scope: SCOPE,
      clientId: info.sso.clientId,
    };
    const tokens = await authorize(endpoints, openUrl);
    if (!tokens.idToken)
      throw new Error(
        'The identity provider did not return an ID token. Check that the app registration allows the openid scope.',
      );
    const k = this.keys();
    // The sign-in token is used once, to register this computer's key. It is not kept.
    const joined = await this.open<Joined>(base, 'POST', '/join/sso', {
      idToken: tokens.idToken,
      signPub: k.signPublic,
      dhPub: k.dhPublic,
    } satisfies JoinSsoBody);
    return this.start(base, joined);
  }

  /**
   * Create a workspace on CiteSeal Cloud with this computer as its first owner. One request, made
   * only when the person asks: it carries the names they typed and this computer's public keys.
   */
  async createCloudWorkspace(input: CloudWorkspaceInput): Promise<Session> {
    const slug = input.slug.trim();
    const problem = slugProblem(slug);
    if (problem) throw new Error(`That address cannot be used. ${problem}`);
    if (!input.teamName.trim()) throw new Error('Give the workspace a name.');
    if (!input.ownerName.trim()) throw new Error('Enter your name.');
    const k = this.keys();
    const made = await this.open<Joined & { serverUrl: string }>(this.cloudUrl, 'POST', '/workspaces', {
      slug,
      teamName: input.teamName.trim(),
      ownerName: input.ownerName.trim(),
      ...(input.ownerEmail?.trim() ? { ownerEmail: input.ownerEmail.trim() } : {}),
      ...(input.accessCode?.trim() ? { accessCode: input.accessCode.trim() } : {}),
      signPub: k.signPublic,
      dhPub: k.dhPublic,
    }).catch((err: unknown) => {
      // A service that has no such page yet answers "Not found", which would tell the person nothing.
      if (err instanceof SyncHttpError && err.status === 404)
        throw new SyncHttpError(
          404,
          'CiteSeal Cloud does not take new workspaces from the app yet. Try again later, or ask for an invite link.',
        );
      throw err;
    });
    // The service says where the workspace is; it must be on the service, and must be this computer that was registered.
    const serverUrl = String(made?.serverUrl ?? '').replace(/\/+$/, '');
    if (!serverUrl.startsWith(`${this.cloudUrl}/`) || made.deviceId !== this.deviceId)
      throw new Error(
        'CiteSeal Cloud gave an answer the app does not understand. Nothing was changed on this computer.',
      );
    return this.start(serverUrl, made);
  }

  /** Stop using the server from this computer. The keys are kept, so rejoining restores access to the same projects. */
  signOut(): void {
    this.secrets.delete(SESSION);
    this.secrets.delete(INVITE_SETUP_KEY);
  }

  /**
   * Hold a server-sent event stream open and hand each event to `onEvent`. Resolves when the server
   * closes it or `signal` aborts; throws if it could not be opened.
   */
  async stream(
    path: string,
    onEvent: (event: string, data: string) => void,
    signal: AbortSignal,
    idleMs = LIVE_IDLE_MS,
  ): Promise<void> {
    const session = this.session;
    if (!session) throw new SyncHttpError(401, 'Not connected to a workspace server.');
    const timestamp = String(Date.now());
    const signature = sign(this.keys(), requestSigningInput('GET', path, timestamp, ''));
    // A connection can die without either end being told (the computer slept, the network changed).
    // The server pings an open stream; one that has said nothing for three pings is dropped here.
    const silent = new AbortController();
    let idle: ReturnType<typeof setTimeout> | undefined;
    const heard = () => {
      clearTimeout(idle);
      idle = setTimeout(() => silent.abort(new SyncOfflineError('The live connection went quiet.')), idleMs);
    };
    const res = await this.net(
      `${session.serverUrl}${path}`,
      {
        headers: {
          Authorization: deviceAuthorization(session.deviceId, timestamp, signature),
          Accept: 'text/event-stream',
        },
        signal: AbortSignal.any([signal, silent.signal]),
      },
      null,
    );
    if (!res.ok || !res.body) throw new SyncHttpError(res.status, `The live connection was refused (${res.status}).`);
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      heard();
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        heard();
        buffer += decoder.decode(chunk, { stream: true });
        for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
          const data = block
            .split('\n')
            .filter((l) => l.startsWith('data: '))
            .map((l) => l.slice(6))
            .join('\n');
          onEvent(event, data);
        }
      }
    } catch (err) {
      if (!signal.aborted) throw err;
    } finally {
      clearTimeout(idle);
    }
  }

  /**
   * A signed GET that says which answer this computer already has (its ETag). The server answers
   * "not modified" with nothing in it when that is still the answer, so nothing is sent twice.
   */
  async requestIfChanged<T>(
    path: string,
    etag: string | null,
  ): Promise<{ changed: false } | { changed: true; value: T; etag: string | null }> {
    const session = this.session;
    if (!session) throw new SyncHttpError(401, 'Not connected to a workspace server.');
    const timestamp = String(Date.now());
    const signature = sign(this.keys(), requestSigningInput('GET', path, timestamp, ''));
    const res = await this.net(`${session.serverUrl}${path}`, {
      headers: {
        Authorization: deviceAuthorization(session.deviceId, timestamp, signature),
        ...(etag ? { 'If-None-Match': etag } : {}),
      },
    });
    if (res.status === 304 && etag) return { changed: false };
    return { changed: true, value: await this.read<T>(res), etag: res.headers.get('ETag') };
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const session = this.session;
    if (!session) throw new SyncHttpError(401, 'Not connected to a workspace server.');
    const text = body !== undefined ? JSON.stringify(body) : '';
    const timestamp = String(Date.now());
    const signature = sign(this.keys(), requestSigningInput(method, path, timestamp, method === 'GET' ? '' : text));
    return this.read<T>(
      await this.net(
        `${session.serverUrl}${path}`,
        {
          method,
          headers: {
            Authorization: deviceAuthorization(session.deviceId, timestamp, signature),
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          body: body !== undefined ? text : undefined,
          // A whole conversation, or a batch of log entries, going up or coming down gets longer than a question and its answer.
        },
        /^\/chats\/[^/]+$|\/entries(\?|$)/.test(path) ? TRANSFER_TIMEOUT_MS : REQUEST_TIMEOUT_MS,
      ),
    );
  }
}

import { generateKeyPairSync, type KeyObject, sign as edSign } from 'node:crypto';
import {
  deviceAuthorization,
  deviceIdOf,
  entrySigningInput,
  requestSigningInput,
  wrapSigningInput,
} from '../protocol/index.ts';

/**
 * What a server has to offer the conformance suite to be run against it: one workspace with its
 * owner already joined, a clock the suite can move, and a way to make more computers. The
 * self-hosted server and the hosted service each supply one (their tests/helpers.ts).
 */

export interface Answer {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the host is handed whatever the plugin declares
  body: any;
}

/** Sends one request to the workspace. `path` is the route alone, as a desktop signs it. */
export type Send = (path: string, init: RequestInit) => Response | Promise<Response>;

/** A computer's keys. The same computer keeps them when it joins a second workspace. */
export interface Identity {
  signPrivate: KeyObject;
  keys: { signPub: string; dhPub: string };
}
export function newIdentity(): Identity {
  const s = generateKeyPairSync('ed25519');
  const d = generateKeyPairSync('x25519');
  const der = (k: { export(o: { format: 'der'; type: 'spki' }): Buffer }) =>
    k.export({ format: 'der', type: 'spki' }).toString('base64');
  return { signPrivate: s.privateKey, keys: { signPub: der(s.publicKey), dhPub: der(d.publicKey) } };
}

/** A computer: its own keys, and requests signed with them. */
export function computer(send: Send, clock: { now: number }, identity: Identity = newIdentity()) {
  const { keys } = identity;
  const id = deviceIdOf(keys.signPub, keys.dhPub);
  const sign = (data: string) => edSign(null, Buffer.from(data), identity.signPrivate).toString('base64');
  const raw = async (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Answer> => {
    const res = await send(path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: unknown = text;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* html */
    }
    return { status: res.status, body: json };
  };
  /** The Authorization header a desktop sends. */
  const authorization = (method: string, path: string, text = '', at = clock.now, signAs = id) => {
    const ts = String(at);
    return deviceAuthorization(signAs, ts, sign(requestSigningInput(method, path, ts, method === 'GET' ? '' : text)));
  };
  /** A signed request. `at` and `signAs` make it stale or borrowed. */
  const call = (
    method: string,
    path: string,
    body?: unknown,
    opts: { at?: number; signAs?: string; headers?: Record<string, string> } = {},
  ) =>
    raw(method, path, body, {
      Authorization: authorization(method, path, body !== undefined ? JSON.stringify(body) : '', opts.at, opts.signAs),
      ...opts.headers,
    });
  return {
    id,
    keys,
    identity,
    raw,
    call,
    sign,
    authorization,
    wrapFor: (scope: string, deviceId: string, wrapped = `wrapped-for-${deviceId}`) => ({
      deviceId,
      wrapped,
      sig: sign(wrapSigningInput(scope, deviceId, wrapped)),
    }),
    entry: (projectId: string, entryId: string, ciphertext: string) => ({
      id: entryId,
      ciphertext,
      sig: sign(entrySigningInput(projectId, entryId, ciphertext)),
    }),
  };
}
export type Computer = ReturnType<typeof computer>;
/** A computer that has joined the workspace. */
export type Member = Computer & { memberId: string; joined: Answer };

export interface Harness {
  /** The server's database, for the few checks of what it stores. */
  db: { query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }> };
  /** The server's clock. A server waiting for a lock moves it instead of taking real time. */
  clock: { now: number };
  request: Send;
  owner: Member;
  /** The token of the link the owner joined with. */
  ownerToken: string;
  join(link: string, name?: string): Promise<Member>;
  /** Invite someone as the owner and join as them. */
  member(name: string, role: 'owner' | 'reviewer' | 'viewer', email?: string): Promise<Member>;
  newComputer(): Computer;
  /** A single sign-on token for that address, as the workspace's identity provider would issue it. */
  idToken(email: string, o?: { audience?: string }): Promise<string>;
  /** Stops the server's next wait for a lock until `release`, so a test can act while a request waits. */
  holdNextWait(): { reached: Promise<void>; release: () => void };
}

export interface Host {
  /** A workspace named "Test team" whose owner, "Olive Owner", has joined. */
  harness(opts?: { sso?: boolean; trustForwardedFor?: boolean }): Promise<Harness>;
  /** What an invite link looks like, token included. */
  inviteLink: RegExp;
}

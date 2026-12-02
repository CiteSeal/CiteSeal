import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { CloudAppConfig, CloudProvider } from '../shared/types';
import type { SecretStore } from './secrets';

export const OAUTH_PORT = 47823;
export const OAUTH_REDIRECT_URI = `http://localhost:${OAUTH_PORT}/oauth/callback`;

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  /** Epoch milliseconds. */
  expiresAt?: number;
  /** Present when the openid scope was requested. */
  idToken?: string;
}

export interface OAuthEndpoints {
  authorize: string;
  token: string;
  /**
   * What the provider is asked to allow: reading, and adding files. Providers do not offer "add only",
   * so what keeps the app from changing anything is its own code: the connectors can only read, and
   * the one place that writes can only create new files in the app's own folder.
   */
  scope: string;
  extraAuthParams?: Record<string, string>;
  clientId: string;
  clientSecret?: string;
  /**
   * Set when the token step goes through a sign-in service that holds the client secret instead of
   * straight to the provider: the service's base address. It adds the client ID and secret itself.
   */
  via?: string;
}

/**
 * App registrations that come with this build, so a person can sign in without their organization
 * registering an app first. A client ID is a public identifier, not a secret: sign-in uses PKCE and
 * these two providers issue tokens to desktop apps without one.
 *
 * Box will not issue or renew a token without a client secret, and a secret cannot be shipped in an
 * app. So for Box the build carries the address of a sign-in service that holds the secret: the
 * token step, and only that, goes through it. It is contacted when a person presses to connect Box
 * this way and when such a sign-in is renewed, never otherwise.
 */
export interface BuiltInCloud {
  dropbox?: string;
  onedrive?: string;
  boxSignIn?: string;
}
export const BUILT_IN_CLOUD: BuiltInCloud = {
  dropbox: import.meta.env?.MAIN_VITE_DROPBOX_CLIENT_ID?.trim() || undefined,
  onedrive: import.meta.env?.MAIN_VITE_ONEDRIVE_CLIENT_ID?.trim() || undefined,
  boxSignIn: import.meta.env?.MAIN_VITE_BOX_SIGNIN_URL?.trim().replace(/\/+$/, '') || undefined,
};

const BOX_AUTHORIZE = 'https://account.box.com/api/oauth2/authorize';
const boxVia = (via: string, clientId: string): OAuthEndpoints => ({
  authorize: BOX_AUTHORIZE,
  token: `${via}/oauth/box/token`,
  scope: 'root_readwrite',
  clientId,
  via,
});

/** An organization's own registration, when one has been entered, always wins over the built-in one. */
export function endpointsFor(
  provider: CloudProvider,
  cfg: CloudAppConfig,
  secrets: SecretStore,
  builtIn: BuiltInCloud = BUILT_IN_CLOUD,
): OAuthEndpoints {
  switch (provider) {
    case 'dropbox':
      return {
        authorize: 'https://www.dropbox.com/oauth2/authorize',
        token: 'https://api.dropboxapi.com/oauth2/token',
        // Reading, plus adding files: the app saves copies it derived in a folder of its own (connectors/derived.ts).
        scope: 'account_info.read files.metadata.read files.content.read files.content.write',
        extraAuthParams: { token_access_type: 'offline' },
        clientId: cfg.dropbox.clientId || builtIn.dropbox || '',
      };
    case 'onedrive': {
      const tenant = encodeURIComponent(cfg.onedrive.tenant || 'common');
      return {
        authorize: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
        token: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
        scope: 'offline_access User.Read Files.ReadWrite.All',
        clientId: cfg.onedrive.clientId || builtIn.onedrive || '',
      };
    }
    case 'box':
      // The client ID is not known yet: the sign-in service is asked for it when the person connects.
      if (!cfg.box.clientId && builtIn.boxSignIn) return boxVia(builtIn.boxSignIn, '');
      return {
        authorize: BOX_AUTHORIZE,
        token: 'https://api.box.com/oauth2/token',
        scope: 'root_readwrite',
        clientId: cfg.box.clientId,
        clientSecret: secrets.get('cloud:box:clientSecret') ?? undefined,
      };
  }
}

/**
 * The endpoints for renewing a sign-in that already exists. It can only be renewed the way it was
 * made, whatever Settings say now: through the same registration, and through the sign-in service
 * if that is how it was made.
 */
export function endpointsForConnection(
  conn: { provider: CloudProvider; clientId?: string; signInVia?: string },
  cfg: CloudAppConfig,
  secrets: SecretStore,
  builtIn: BuiltInCloud = BUILT_IN_CLOUD,
): OAuthEndpoints {
  if (conn.signInVia) return boxVia(conn.signInVia, conn.clientId ?? '');
  const ep = endpointsFor(conn.provider, cfg, secrets, { ...builtIn, boxSignIn: undefined });
  return conn.clientId ? { ...ep, clientId: conn.clientId } : ep;
}

/** Ask the sign-in service which Box client ID to send people to Box with. */
export async function resolveVia(ep: OAuthEndpoints): Promise<OAuthEndpoints> {
  if (!ep.via || ep.clientId) return ep;
  const host = new URL(ep.via).host;
  let clientId: string | undefined;
  try {
    const res = await fetch(`${ep.via}/oauth/config`, { signal: AbortSignal.timeout(15_000) });
    clientId = ((await res.json()) as { box?: { clientId?: string } | null }).box?.clientId;
  } catch {
    throw new Error(
      `Could not reach ${host} to start the Box sign-in. Check your internet connection and try again, or use your organization's own Box app.`,
    );
  }
  if (!clientId)
    throw new Error(
      `Box sign-in through ${host} is not available at the moment. Use your organization's own Box app registration instead.`,
    );
  return { ...ep, clientId };
}

const b64url = (buf: Buffer) => buf.toString('base64url');

export async function tokenRequest(ep: OAuthEndpoints, params: Record<string, string>): Promise<TokenSet> {
  // A sign-in service sets the client ID and secret itself and refuses a request that carries them.
  const body = new URLSearchParams(ep.via ? params : { client_id: ep.clientId, ...params });
  if (ep.clientSecret && !ep.via) body.set('client_secret', ep.clientSecret);
  const res = await fetch(ep.token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    id_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(`Token request failed (${res.status}): ${json.error_description ?? json.error ?? 'unknown error'}`);
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: json.expires_in ? Date.now() + json.expires_in * 1000 : undefined,
    idToken: json.id_token,
  };
}

/** Wait for the provider to redirect the browser back to the loopback address. */
function waitForCallback(state: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const servers: http.Server[] = [];
    const finish = (err: Error | null, code?: string) => {
      clearTimeout(timer);
      // Drop kept-alive connections too: otherwise a browser could deliver the next sign-in's
      // callback to this finished listener over a reused connection, and that sign-in would hang.
      for (const s of servers) {
        s.close();
        setImmediate(() => s.closeAllConnections());
      }
      if (err) reject(err);
      else resolve(code!);
    };
    const handler: http.RequestListener = (req, res) => {
      const url = new URL(req.url ?? '/', OAUTH_REDIRECT_URI);
      if (url.pathname !== '/oauth/callback') {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get('error_description') ?? url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const ok = !error && code && url.searchParams.get('state') === state;
      res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
      res.end(
        `<html><body style="font-family:system-ui;padding:40px"><h2>${ok ? 'Connected' : 'Connection failed'}</h2>` +
          `<p>${ok ? 'You can close this tab and return to the app.' : 'Return to the app and try again.'}</p></body></html>`,
      );
      if (ok) finish(null, code);
      else finish(new Error(error ?? 'The sign-in response did not match this request.'));
    };
    const timer = setTimeout(() => finish(new Error('Timed out waiting for sign-in.')), 5 * 60 * 1000);
    signal.addEventListener('abort', () => finish(new Error('Sign-in canceled.')));
    // "localhost" may resolve to either loopback family in the browser, so listen on both.
    let listening = 0;
    for (const host of ['127.0.0.1', '::1']) {
      const server = http.createServer(handler);
      server.on('error', () => {
        if (host === '127.0.0.1')
          finish(new Error(`Port ${OAUTH_PORT} is in use; close whatever is using it and retry.`));
      });
      server.listen(OAUTH_PORT, host, () => {
        listening += 1;
      });
      servers.push(server);
    }
    void listening;
  });
}

/** Authorization-code flow with PKCE through the system browser. */
export async function authorize(
  ep: OAuthEndpoints,
  openUrl: (url: string) => Promise<void> | void,
  signal: AbortSignal = new AbortController().signal,
): Promise<TokenSet> {
  if (!ep.clientId) throw new Error("Add this provider's app client ID in Settings before connecting.");
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const state = b64url(randomBytes(16));
  const url = new URL(ep.authorize);
  url.search = new URLSearchParams({
    client_id: ep.clientId,
    response_type: 'code',
    redirect_uri: OAUTH_REDIRECT_URI,
    scope: ep.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...ep.extraAuthParams,
  }).toString();

  const pending = waitForCallback(state, signal);
  await openUrl(url.toString());
  const code = await pending;
  return tokenRequest(ep, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: OAUTH_REDIRECT_URI,
    code_verifier: verifier,
  });
}

/** Hands out a valid access token for one connection, refreshing and persisting as needed. */
export class TokenManager {
  private refreshing: Promise<string> | null = null;

  constructor(
    private readonly secretKey: string,
    private readonly secrets: SecretStore,
    private readonly endpoints: () => OAuthEndpoints,
  ) {}

  static save(secrets: SecretStore, secretKey: string, tokens: TokenSet): void {
    secrets.set(secretKey, JSON.stringify(tokens));
  }

  getToken = async (): Promise<string> => {
    const raw = this.secrets.get(this.secretKey);
    if (!raw) throw new Error('This cloud connection has no stored credentials; reconnect it in Settings.');
    const tokens = JSON.parse(raw) as TokenSet;
    if (!tokens.expiresAt || tokens.expiresAt - Date.now() > 60_000) return tokens.accessToken;
    if (!tokens.refreshToken) throw new Error('The cloud sign-in has expired; reconnect it in Settings.');
    // Box rotates refresh tokens, so concurrent refreshes must share one request.
    this.refreshing ??= tokenRequest(this.endpoints(), {
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
    })
      .then((fresh) => {
        TokenManager.save(this.secrets, this.secretKey, {
          ...fresh,
          refreshToken: fresh.refreshToken ?? tokens.refreshToken,
        });
        return fresh.accessToken;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  };
}

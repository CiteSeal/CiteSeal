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
  /** Read-only scopes only. */
  scope: string;
  extraAuthParams?: Record<string, string>;
  clientId: string;
  clientSecret?: string;
}

export function endpointsFor(provider: CloudProvider, cfg: CloudAppConfig, secrets: SecretStore): OAuthEndpoints {
  switch (provider) {
    case 'dropbox':
      return {
        authorize: 'https://www.dropbox.com/oauth2/authorize',
        token: 'https://api.dropboxapi.com/oauth2/token',
        scope: 'account_info.read files.metadata.read files.content.read',
        extraAuthParams: { token_access_type: 'offline' },
        clientId: cfg.dropbox.clientId,
      };
    case 'onedrive': {
      const tenant = encodeURIComponent(cfg.onedrive.tenant || 'common');
      return {
        authorize: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
        token: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
        scope: 'offline_access User.Read Files.Read.All',
        clientId: cfg.onedrive.clientId,
      };
    }
    case 'box':
      return {
        authorize: 'https://account.box.com/api/oauth2/authorize',
        token: 'https://api.box.com/oauth2/token',
        scope: 'root_readonly',
        clientId: cfg.box.clientId,
        clientSecret: secrets.get('cloud:box:clientSecret') ?? undefined,
      };
  }
}

const b64url = (buf: Buffer) => buf.toString('base64url');

export async function tokenRequest(ep: OAuthEndpoints, params: Record<string, string>): Promise<TokenSet> {
  const body = new URLSearchParams({ client_id: ep.clientId, ...params });
  if (ep.clientSecret) body.set('client_secret', ep.clientSecret);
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
    signal.addEventListener('abort', () => finish(new Error('Sign-in cancelled.')));
    // "localhost" may resolve to either loopback family in the browser, so listen on both.
    let listening = 0;
    for (const host of ['127.0.0.1', '::1']) {
      const server = http.createServer(handler);
      server.on('error', () => {
        if (host === '127.0.0.1') finish(new Error(`Port ${OAUTH_PORT} is in use; close whatever is using it and retry.`));
      });
      server.listen(OAUTH_PORT, host, () => { listening += 1; });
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
  if (!ep.clientId) throw new Error('Add this provider\'s app client ID in Settings before connecting.');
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
        TokenManager.save(this.secrets, this.secretKey, { ...fresh, refreshToken: fresh.refreshToken ?? tokens.refreshToken });
        return fresh.accessToken;
      })
      .finally(() => { this.refreshing = null; });
    return this.refreshing;
  };
}

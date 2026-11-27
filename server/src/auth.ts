import { createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';

export interface Identity {
  /** "<issuer>|<sub>": stable for the life of the account, unlike a name or email. */
  subject: string;
  email: string;
  name: string;
}

export type TokenVerifier = (token: string) => Promise<Identity>;

export class AuthError extends Error {}

export function oidcVerifier(opts: { issuer: string; audience: string; keys: JWTVerifyGetKey; emailClaims: string[] }): TokenVerifier {
  return async (token) => {
    let payload;
    try {
      ({ payload } = await jwtVerify(token, opts.keys, {
        issuer: opts.issuer,
        audience: opts.audience,
        algorithms: ['RS256', 'RS384', 'RS512', 'PS256', 'ES256', 'ES384'],
        clockTolerance: 30,
      }));
    } catch {
      throw new AuthError('The sign-in token is invalid or has expired.');
    }
    if (!payload.sub) throw new AuthError('The sign-in token has no subject.');
    let email = '';
    for (const claim of opts.emailClaims) {
      const v = payload[claim];
      if (typeof v === 'string' && v.includes('@')) {
        email = v.trim().toLowerCase();
        break;
      }
    }
    if (!email) throw new AuthError('The sign-in token carries no email address.');
    if (payload.email_verified === false) throw new AuthError('The identity provider has not verified this email address.');
    return {
      subject: `${opts.issuer}|${payload.sub}`,
      email,
      name: typeof payload.name === 'string' ? payload.name : '',
    };
  };
}

/**
 * The provider's signing keys, fetched and cached on demand. Normally located through the
 * issuer's discovery document; jwksUri overrides that when the issuer URL cannot be reached
 * from where the server runs.
 */
export async function discoverKeys(issuer: string, jwksUri: string | null = null): Promise<JWTVerifyGetKey> {
  if (jwksUri) return createRemoteJWKSet(new URL(jwksUri));
  const res = await fetch(`${issuer}/.well-known/openid-configuration`);
  if (!res.ok) throw new Error(`OIDC discovery failed for ${issuer} (${res.status})`);
  const doc = (await res.json()) as { jwks_uri?: string };
  if (!doc.jwks_uri) throw new Error(`OIDC discovery document for ${issuer} has no jwks_uri`);
  return createRemoteJWKSet(new URL(doc.jwks_uri));
}

export const BREAK_GLASS_PREFIX = 'breakglass:';

export function breakGlassMatches(presented: string, expectedSha256: string): boolean {
  const got = createHash('sha256').update(presented).digest();
  const want = Buffer.from(expectedSha256, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

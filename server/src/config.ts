export interface Config {
  port: number;
  databaseUrl: string;
  /** OIDC issuer URL. For Entra ID use the tenant-specific one: https://login.microsoftonline.com/<tenant-id>/v2.0 */
  oidcIssuer: string;
  /** The app registration's client ID; tokens issued for any other audience are refused. */
  oidcAudience: string;
  /** Where to fetch signing keys, when the issuer URL is not reachable from the server (e.g. inside Docker). */
  oidcJwksUri: string | null;
  /** Token claims tried in order for the user's email. */
  emailClaims: string[];
  /** Created as an invited owner when the server starts with no members. */
  bootstrapOwnerEmail: string | null;
  /** SHA-256 (hex) of the break-glass token; break-glass access is off when unset. */
  breakGlassSha256: string | null;
  /** True when a reverse proxy in front of the server sets X-Forwarded-For. */
  trustForwardedFor: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const need = (key: string): string => {
    const v = env[key]?.trim();
    if (!v) throw new Error(`Missing required environment variable ${key}`);
    return v;
  };
  const issuer = need('OIDC_ISSUER').replace(/\/+$/, '');
  if (/login\.microsoftonline\.com\/(common|organizations|consumers)\//.test(`${issuer}/`)) {
    // A multi-tenant issuer would let accounts from any tenant present an email claim of their choosing.
    throw new Error('OIDC_ISSUER must name one Entra tenant (…/<tenant-id>/v2.0), not common/organizations/consumers.');
  }
  const breakGlass = env.BREAK_GLASS_TOKEN_SHA256?.trim().toLowerCase() || null;
  if (breakGlass && !/^[0-9a-f]{64}$/.test(breakGlass)) {
    throw new Error('BREAK_GLASS_TOKEN_SHA256 must be a 64-character hex SHA-256 digest.');
  }
  return {
    port: Number(env.PORT ?? 8787),
    databaseUrl: need('DATABASE_URL'),
    oidcIssuer: issuer,
    oidcAudience: need('OIDC_AUDIENCE'),
    oidcJwksUri: env.OIDC_JWKS_URI?.trim() || null,
    emailClaims: (env.OIDC_EMAIL_CLAIMS ?? 'email,preferred_username').split(',').map((s) => s.trim()).filter(Boolean),
    bootstrapOwnerEmail: env.BOOTSTRAP_OWNER_EMAIL?.trim().toLowerCase() || null,
    trustForwardedFor: /^(1|true|yes)$/i.test(env.TRUST_FORWARDED_FOR?.trim() ?? ''),
    breakGlassSha256: breakGlass,
  };
}

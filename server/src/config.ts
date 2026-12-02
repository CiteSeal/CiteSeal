export interface Config {
  port: number;
  databaseUrl: string;
  /** The certificate authority of a managed database, as PEM text. Null for a database on the same machine. */
  databaseCaCert: string | null;
  /** The address people reach the server at, used in invite links. */
  publicUrl: string;
  /** Used only when the server starts empty. */
  teamName: string;
  ownerName: string;
  ownerEmail: string | null;
  /** Single sign-on is optional. Both issuer and audience must be set to turn it on. */
  oidcIssuer: string | null;
  /** The app registration's client ID; tokens issued for any other audience are refused. */
  oidcAudience: string | null;
  /** Where to fetch signing keys, when the issuer URL is not reachable from the server (e.g. inside Docker). */
  oidcJwksUri: string | null;
  /** Token claims tried in order for the user's email. */
  emailClaims: string[];
  /** True when a reverse proxy in front of the server sets X-Forwarded-For. */
  trustForwardedFor: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const need = (key: string): string => {
    const v = env[key]?.trim();
    if (!v) throw new Error(`Missing required environment variable ${key}`);
    return v;
  };
  const issuer = env.OIDC_ISSUER?.trim().replace(/\/+$/, '') || null;
  const audience = env.OIDC_AUDIENCE?.trim() || null;
  if (Boolean(issuer) !== Boolean(audience))
    throw new Error('Set both OIDC_ISSUER and OIDC_AUDIENCE to turn on single sign-on, or neither.');
  if (issuer && /login\.microsoftonline\.com\/(common|organizations|consumers)\//.test(`${issuer}/`)) {
    // A multi-tenant issuer would let accounts from any tenant present an email claim of their choosing.
    throw new Error('OIDC_ISSUER must name one Entra tenant (…/<tenant-id>/v2.0), not common/organizations/consumers.');
  }
  const port = Number(env.PORT ?? 8787);
  return {
    port,
    databaseUrl: need('DATABASE_URL'),
    databaseCaCert: env.DATABASE_CA_CERT?.trim() || null,
    publicUrl: (env.PUBLIC_URL?.trim() || `http://localhost:${port}`).replace(/\/+$/, ''),
    teamName: env.TEAM_NAME?.trim() || 'Review team',
    ownerName: env.OWNER_NAME?.trim() || '',
    ownerEmail: env.OWNER_EMAIL?.trim().toLowerCase() || null,
    oidcIssuer: issuer,
    oidcAudience: audience,
    oidcJwksUri: env.OIDC_JWKS_URI?.trim() || null,
    emailClaims: (env.OIDC_EMAIL_CLAIMS ?? 'email,preferred_username')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    trustForwardedFor: /^(1|true|yes)$/i.test(env.TRUST_FORWARDED_FOR?.trim() ?? ''),
  };
}

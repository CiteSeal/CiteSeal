/**
 * The address this computer appears under on the internet, as reported by a
 * lookup service. The computer's own network addresses are usually private
 * ones (10.x, 192.168.x) that many machines share, so this is what identifies
 * where a document was opened from.
 *
 * PLACEHOLDER: no real service is configured yet. Replace the address below, or
 * set FORENSIC_HARNESS_PUBLIC_IP_URL, with a service your organisation runs or
 * trusts. It must answer a GET with either the bare address as text or JSON
 * containing an "ip" field. Until then no request is made and the public
 * address is recorded as unknown.
 */
export const PUBLIC_IP_API_PLACEHOLDER = 'https://ip-lookup.example/v1/ip';

const CACHE_MS = 10 * 60 * 1000;
const IP = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{3,45})$/i;

export function publicIpUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = env.FORENSIC_HARNESS_PUBLIC_IP_URL?.trim() || PUBLIC_IP_API_PLACEHOLDER;
  try {
    const { protocol, hostname } = new URL(url);
    // Reserved names (RFC 2606) never resolve: that is the placeholder, not a service.
    if (protocol !== 'https:' || /(^|\.)(example|invalid|test)$/.test(hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

export function createPublicIpLookup(url: string | null, fetchImpl: typeof fetch = fetch, now: () => number = Date.now) {
  let cached: { at: number; ip: string | null } | null = null;
  /** The public address, or null when no service is configured or it could not be reached. Never throws. */
  return async (): Promise<string | null> => {
    if (!url) return null;
    if (cached && now() - cached.at < CACHE_MS) return cached.ip;
    let ip: string | null = null;
    try {
      const res = await fetchImpl(url, { headers: { accept: 'application/json, text/plain' }, signal: AbortSignal.timeout(4000) });
      const body = (await res.text()).trim();
      let value = body;
      try {
        const parsed = JSON.parse(body) as { ip?: unknown };
        if (typeof parsed?.ip === 'string') value = parsed.ip.trim();
      } catch { /* plain text */ }
      if (res.ok && IP.test(value)) ip = value;
    } catch { /* offline or refused: recorded as unknown */ }
    cached = { at: now(), ip };
    return ip;
  };
}

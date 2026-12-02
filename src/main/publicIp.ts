/**
 * The address this computer appears under on the internet, as reported by a
 * lookup service. The computer's own network addresses are usually private
 * ones (10.x, 192.168.x) that many machines share, so this is what identifies
 * where a document was opened from.
 *
 * The default service is icanhazip.com, run by Cloudflare: free, no key, and
 * it answers with the bare address. It sees that this computer asked, and
 * nothing else. Set CITESEAL_PUBLIC_IP_URL to another HTTPS service
 * (one that answers with the address as text, or JSON with an "ip" field), or
 * to "off" to make no lookup at all.
 */
export const PUBLIC_IP_API = 'https://icanhazip.com';

const CACHE_MS = 10 * 60 * 1000;
const IP = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{3,45})$/i;

export function publicIpUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = env.CITESEAL_PUBLIC_IP_URL?.trim() || PUBLIC_IP_API;
  if (/^(off|none|false|0)$/i.test(url)) return null;
  try {
    // The answer is written to the audit log, so it is only taken over an authenticated connection.
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function createPublicIpLookup(
  url: string | null,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
) {
  let cached: { at: number; ip: string | null } | null = null;
  /** The public address, or null when no service is configured or it could not be reached. Never throws. */
  return async (): Promise<string | null> => {
    if (!url) return null;
    if (cached && now() - cached.at < CACHE_MS) return cached.ip;
    let ip: string | null = null;
    try {
      const res = await fetchImpl(url, {
        headers: { accept: 'application/json, text/plain' },
        signal: AbortSignal.timeout(4000),
      });
      const body = (await res.text()).trim();
      let value = body;
      try {
        const parsed = JSON.parse(body) as { ip?: unknown };
        if (typeof parsed?.ip === 'string') value = parsed.ip.trim();
      } catch {
        /* plain text */
      }
      if (res.ok && IP.test(value)) ip = value;
    } catch (err) {
      console.warn('[publicIp] lookup failed: recorded as unknown', err);
    }
    cached = { at: now(), ip };
    return ip;
  };
}

import { sha256Hex } from './util';

/**
 * A copy of a provider's published terms or data-handling page, taken when a report is exported.
 * A policy summary in the app is only as current as the app; this records what the provider's own
 * page said at that moment, with a fingerprint of exactly what the server returned.
 */
export interface PageSnapshot {
  url: string;
  fetchedAt: string;
  ok: boolean;
  /** Why there is no copy: the request failed, timed out, or the server refused. */
  error?: string;
  status?: number;
  /** Where the request ended up after redirects. */
  finalUrl?: string;
  contentType?: string;
  bytes?: number;
  /** SHA-256 of the response body exactly as received. */
  sha256?: string;
  /** The page's readable text, as served. Pages that build themselves with scripts may show little. */
  text?: string;
  /** True when the text was longer than the report carries; the fingerprint still covers all of it. */
  truncated?: boolean;
}

export interface FetchedPage {
  status: number;
  finalUrl: string;
  contentType: string;
  body: Buffer;
}
export type PageFetcher = (url: string) => Promise<FetchedPage>;

const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_TEXT = 40_000;

/** Asks for a page the way a browser would, sending nothing that identifies the person or the project. */
export const fetchPage: PageFetcher = async (url) => {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(15_000),
    headers: {
      'user-agent': 'Mozilla/5.0 (compatible; CiteSeal policy snapshot)',
      accept: 'text/html,text/plain;q=0.9,*/*;q=0.5',
    },
  });
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > MAX_BYTES) throw new Error(`the page is larger than ${MAX_BYTES / 1024 / 1024} MB`);
  return { status: res.status, finalUrl: res.url || url, contentType: res.headers.get('content-type') ?? '', body };
};

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  hellip: '…',
  copy: '©',
};

/** The largest block a page marks as its main content, if it marks one. */
function mainPart(html: string): string {
  const parts = [...html.matchAll(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].map((m) => m[2]);
  const longest = parts.sort((a, b) => b.length - a.length)[0];
  // A page whose "main" block holds almost nothing built itself with scripts; keep the whole page then.
  return longest && longest.length > 500 ? longest : html;
}

/**
 * The words of an HTML page's main content, in reading order, without markup, scripts or styling.
 * Menus, page headers and footers, forms and buttons are left out so that the policy itself is what is read.
 */
export function pageText(html: string): string {
  const bare = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(
      /<(script|style|noscript|svg|head|template|iframe|nav|aside|footer|form|button|select)\b[\s\S]*?<\/\1\s*>/gi,
      ' ',
    );
  return mainPart(bare)
    .replace(/<header\b[\s\S]*?<\/header\s*>/gi, (block) => (/<h1\b/i.test(block) ? block : ' '))
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer|ul|ol|table|blockquote|pre)\s*>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole)
    .replace(/[ \t\r\f\v\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function snapshotPage(url: string, fetcher: PageFetcher, at: string): Promise<PageSnapshot> {
  if (!/^https:\/\//.test(url)) return { url, fetchedAt: at, ok: false, error: 'not an https address' };
  try {
    const page = await fetcher(url);
    const base = {
      url,
      fetchedAt: at,
      status: page.status,
      finalUrl: page.finalUrl,
      contentType: page.contentType,
      bytes: page.body.length,
      sha256: sha256Hex(page.body),
    };
    if (page.status < 200 || page.status >= 300)
      return { ...base, ok: false, error: `the server answered ${page.status}` };
    const raw = page.body.toString('utf8');
    const text = /html/i.test(page.contentType) || /^\s*</.test(raw) ? pageText(raw) : raw.trim();
    return { ...base, ok: true, text: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT };
  } catch (err) {
    const reason =
      err instanceof Error ? (err.name === 'TimeoutError' ? 'no answer within 15 seconds' : err.message) : String(err);
    return { url, fetchedAt: at, ok: false, error: reason };
  }
}

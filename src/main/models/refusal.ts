/*
 * A provider that screens what it is sent and turns a request away for its content, before any model reads it:
 * Qwen's "data_inspection_failed", Azure OpenAI's content filter, OpenAI's content policy. It is not a fault to
 * retry or a setting to drop. Sending the same text to the same provider is refused again, so the harness takes
 * the refused text out of what it sends and says on the record what was not read.
 */

/** The error codes providers give when they refuse what they were sent for its content. */
const REFUSAL_CODES = new Set([
  'data_inspection_failed', // Qwen (Alibaba Cloud Model Studio)
  'datainspectionfailed',
  'content_filter', // Azure OpenAI
  'responsibleaipolicyviolation', // Azure OpenAI, inner error
  'content_policy_violation', // OpenAI
]);

export class InputRefusedError extends Error {
  constructor(
    /** The model profile's name, as the reviewer knows it. */
    readonly profile: string,
    readonly status: number,
    /** The provider's own code, e.g. data_inspection_failed. */
    readonly code: string,
    /** The provider's own words. */
    readonly providerMessage: string,
  ) {
    const said = providerMessage.trim();
    super(
      `${profile}'s content filter refused what it was sent (${code})` +
        (said ? `: “${said.replace(/[.!]$/, '')}.”` : '.'),
    );
    this.name = 'InputRefusedError';
  }
}

export function isInputRefused(err: unknown): err is InputRefusedError {
  return err instanceof InputRefusedError;
}

/**
 * Whether an error reply is a content refusal, and its code and message. The body may be plain JSON or, from a
 * streaming endpoint, an event line ("data: {...}"). Only 400 and 403 replies count: a refusal is a bad request,
 * never a busy or failed server.
 */
export function inputRefusalOf(status: number, body: string): { code: string; message: string } | null {
  if (status !== 400 && status !== 403) return null;
  const text = body.trim().replace(/^data:\s*/, '');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const error = (json as { error?: unknown } | null)?.error ?? json;
  if (!error || typeof error !== 'object') return null;
  const e = error as Record<string, unknown>;
  const inner = (e.innererror ?? e.inner_error) as Record<string, unknown> | undefined;
  const codes = [e.code, e.type, inner?.code]
    .filter((c): c is string => typeof c === 'string')
    .map((c) => c.toLowerCase());
  const code = codes.find((c) => REFUSAL_CODES.has(c));
  if (!code) return null;
  return { code: typeof e.code === 'string' ? e.code : code, message: typeof e.message === 'string' ? e.message : '' };
}

/**
 * How many times each model profile on this computer had what it was sent refused by its provider, from a project's
 * `model.refused` audit entries. An entry names the profile by id (since December 2026) and always by name and
 * address. One written by this computer counts for its profile; one written elsewhere (a teammate's, or an older
 * entry without the id) counts for the profiles here with the same name or, failing that, the same address, since the
 * screening belongs to the provider. Profiles that were never refused are left out.
 */
export function countRefusals(
  entries: readonly { action: string; detail: Record<string, unknown> }[],
  profiles: readonly { id: string; name: string; kind: string; baseUrl?: string }[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  const add = (id: string) => (counts[id] = (counts[id] ?? 0) + 1);
  const endpointOf = (p: (typeof profiles)[number]) => p.baseUrl ?? (p.kind === 'anthropic' ? 'api.anthropic.com' : '');
  for (const e of entries) {
    if (e.action !== 'model.refused') continue;
    const d = e.detail;
    const own = typeof d.profileId === 'string' ? profiles.find((p) => p.id === d.profileId) : undefined;
    if (own) {
      add(own.id);
      continue;
    }
    const named = profiles.filter((p) => typeof d.profile === 'string' && p.name === d.profile);
    const sameAddress = named.length
      ? named
      : profiles.filter((p) => typeof d.endpoint === 'string' && d.endpoint !== '' && endpointOf(p) === d.endpoint);
    for (const p of sameAddress) add(p.id);
  }
  return counts;
}

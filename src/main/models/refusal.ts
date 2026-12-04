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

/** The newest protocol this code speaks: what a server gives as `protocol` at GET /info. */
export const PROTOCOL_VERSION = 1;
/** The oldest protocol this code still speaks: what a server gives as `protocolMin`. */
export const PROTOCOL_MIN_VERSION = 1;

/**
 * Whether a desktop built from this code and a server giving this answer have a protocol in
 * common. A server that says nothing about the oldest it speaks speaks only its newest.
 */
export function speaksWith(server: { protocol: number; protocolMin?: number }): boolean {
  return (server.protocolMin ?? server.protocol) <= PROTOCOL_VERSION && PROTOCOL_MIN_VERSION <= server.protocol;
}

/**
 * What a server gives as `events` at GET /info when it offers GET /events: 1 for change notices, 2 when
 * the same stream also carries the live messages and session notices of the computer's projects, so that
 * a computer needs no stream per project.
 */
export const EVENTS_VERSION = 2;

/** How long a desktop waits for a server to answer before treating it as unreachable. */
export const REQUEST_TIMEOUT_MS = 30_000;
/** The same for a request that carries or fetches a whole conversation, which may be tens of megabytes. */
export const TRANSFER_TIMEOUT_MS = 180_000;

/** How far a request's timestamp may be from the server's clock. */
export const CLOCK_SKEW_MS = 5 * 60 * 1000;
export const INVITE_DAYS = 7;
export const MAX_NAME_CHARS = 200;

/** One log entry, encrypted. */
export const MAX_ENTRY_CHARS = 400_000;
/** How many log entries one request may carry, sent or fetched, unless the server says otherwise at GET /usage. */
export const MAX_ENTRIES_PER_REQUEST = 200;
/** The most a server may allow in one fetch of a log. */
export const MAX_ENTRIES_PER_FETCH = 500;

export const MAX_LIVE_CHARS = 100_000;
/** How often an open live stream is pinged, and its membership checked again. */
export const LIVE_PING_MS = 20_000;
/** A desktop that has heard nothing on an open stream for this long, three pings, takes it for dead and connects again. */
export const LIVE_IDLE_MS = 3 * LIVE_PING_MS;

export const MAX_CHAT_HEAD_CHARS = 20_000;
export const MAX_CHAT_CHARS = 24_000_000;
/** Above the largest conversation, to leave room for the rest of the request. */
export const MAX_REQUEST_BYTES = MAX_CHAT_CHARS + 1_000_000;
/** A request from a computer that is not registered yet: joining, or creating a workspace. */
export const MAX_UNSIGNED_REQUEST_BYTES = 64_000;

/** How long a session lock lasts without being renewed. */
export const LOCK_LEASE_MS = 60_000;
/** How often the holder renews it while its model runs: three tries inside one lease. */
export const LOCK_RENEW_MS = LOCK_LEASE_MS / 3;
/** The longest one request waits for a session lock; a waiting request holds a database connection. The app asks again to wait longer. */
export const MAX_LOCK_WAIT_MS = 10_000;
export const LOCK_POLL_MS = 500;
/** The same while the request is listening for the lock's notice: the look is then only a net under a missed notice. */
export const LOCK_POLL_LISTENING_MS = 2_000;
/** After waiting this long, a message may be run by any writer, not only its sender. */
export const QUEUE_FALLBACK_MS = 30_000;
/** One queued message, encrypted, and how many may wait in one session. */
export const MAX_QUEUED_CHARS = 400_000;
export const MAX_QUEUE_LENGTH = 100;
export const MAX_CONFIG_CHARS = 100_000;
export const MAX_TOKEN_CHARS = 100;

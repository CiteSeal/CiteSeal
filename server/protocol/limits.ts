/** The number a server gives at GET /info. A desktop refuses a server that speaks another. */
export const PROTOCOL_VERSION = 1;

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

export const MAX_CHAT_HEAD_CHARS = 20_000;
export const MAX_CHAT_CHARS = 24_000_000;
/** Above the largest conversation, to leave room for the rest of the request. */
export const MAX_REQUEST_BYTES = MAX_CHAT_CHARS + 1_000_000;

/** How long a session lock lasts without being renewed. */
export const LOCK_LEASE_MS = 60_000;
/** How often the holder renews it while its model runs: three tries inside one lease. */
export const LOCK_RENEW_MS = LOCK_LEASE_MS / 3;
/** The longest one request waits for a session lock; a waiting request holds a database connection. The app asks again to wait longer. */
export const MAX_LOCK_WAIT_MS = 10_000;
export const LOCK_POLL_MS = 500;
/** After waiting this long, a message may be run by any writer, not only its sender. */
export const QUEUE_FALLBACK_MS = 30_000;
/** One queued message, encrypted, and how many may wait in one session. */
export const MAX_QUEUED_CHARS = 400_000;
export const MAX_QUEUE_LENGTH = 100;
export const MAX_CONFIG_CHARS = 100_000;
export const MAX_TOKEN_CHARS = 100;

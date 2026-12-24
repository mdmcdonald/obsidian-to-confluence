/**
 * Bounded retry policy for Confluence API calls (F9).
 *
 * A publish of thousands of pages runs for a long time and a single transient 503 or a
 * rate-limit response should not cost the whole run. This module holds the
 * pure decisions — is this retryable, how long do we wait — so they can be
 * unit-tested without a transport.
 */

/** Statuses worth retrying: rate limiting and transient gateway failures. */
export const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 502, 503, 504]);

/** How often to try again, and how long to wait. */
export interface RetryPolicy {
	/** The most retries of one request. */
	retryMax: number;
	/** The wait before the first retry, in milliseconds. It doubles for each further one. */
	retryBaseMs: number;
	/** How long to wait for an answer, in milliseconds. */
	timeoutMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = { retryMax: 3, retryBaseMs: 1000, timeoutMs: 60_000 };

/** Upper bound on the random jitter added to each backoff, in milliseconds. */
export const JITTER_MAX_MS = 250;

/** The longest wait a `Retry-After` can ask for, so that a mistaken one cannot stall a publish for an hour. */
export const RETRY_AFTER_MAX_MS = 60_000;

/**
 * Whether an HTTP status should be retried. Every other 4xx is a request the
 * server will reject identically next time; `undefined` means the transport
 * failed before a status existed (a network error), which is retryable.
 */
export function isRetryableStatus(status: number | undefined): boolean {
	if (status === undefined) return true; // network-level failure
	return RETRYABLE_STATUSES.has(status);
}

/**
 * Delay before attempt `attempt` (0-based) of a retry.
 *
 * Exponential backoff from `baseMs`, or the server's `Retry-After` when that is
 * longer, plus jitter. An earlier attempt than the server asked for would only be
 * refused again.
 *
 * `jitterFraction` is injectable so tests are deterministic.
 */
export function retryDelay(
	attempt: number,
	baseMs: number,
	retryAfterMs?: number,
	jitterFraction = Math.random(),
): number {
	const backoff = Math.max(0, baseMs) * Math.pow(2, attempt);
	const requested = Math.min(retryAfterMs ?? 0, RETRY_AFTER_MAX_MS);
	return Math.max(backoff, requested) + Math.floor(jitterFraction * JITTER_MAX_MS);
}

/**
 * Parse a `Retry-After` header (delta-seconds or an HTTP date) to milliseconds.
 * Returns undefined when absent or unparseable.
 */
export function parseRetryAfter(header: string | undefined | null, now = Date.now()): number | undefined {
	if (!header) return undefined;
	const trimmed = String(header).trim();
	if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
	const at = Date.parse(trimmed);
	if (Number.isNaN(at)) return undefined;
	return Math.max(0, at - now);
}

/**
 * Attachment uploads are the one request that is not sent again after a 5xx or no
 * answer. Data Center may have stored the file already, and every further upload
 * adds a version to it. The other writes are safe to repeat: a page update names
 * its version, and a page that exists is not created twice.
 */
export function isAttachmentUpload(url: string | undefined, method: string | undefined): boolean {
	if (!url) return false;
	const m = (method ?? "GET").toUpperCase();
	if (m !== "POST" && m !== "PUT") return false;
	return /\/child\/attachment(\/|$|\?)/.test(url);
}

/**
 * The full retry decision for one failed attempt.
 *
 * `attempt` is 0-based (0 = the first failure). Returns the delay to wait, or
 * null when the request must not be retried.
 */
export function planRetry(options: {
	attempt: number;
	retryMax: number;
	retryBaseMs: number;
	status: number | undefined;
	url?: string;
	method?: string;
	retryAfterMs?: number;
	jitterFraction?: number;
}): number | null {
	const { attempt, retryMax, retryBaseMs, status, url, method, retryAfterMs, jitterFraction } = options;
	if (attempt >= Math.max(0, retryMax)) return null;
	if (!isRetryableStatus(status)) return null;
	// A 5xx / network failure on an attachment upload may already have been
	// applied server-side; 429 is safe because the request never reached the
	// handler.
	if (status !== 429 && isAttachmentUpload(url, method)) return null;
	return retryDelay(attempt, retryBaseMs, retryAfterMs, jitterFraction);
}

/** One attempt's outcome: an answer from the server, or the error that prevented one. */
export type AttemptOutcome<R> =
	| {
			response: R;
			status: number;
			/** Milliseconds the server asked us to wait, if it sent Retry-After. */
			retryAfterMs?: number;
	  }
	| { error: unknown };

export interface RunWithRetryOptions<R> {
	/** Perform one attempt. Must not throw — failures come back as `error`. */
	attempt: (attemptIndex: number) => Promise<AttemptOutcome<R>>;
	/** Sleep between attempts; injected so tests need no real timers. */
	wait: (ms: number) => Promise<void>;
	retryMax: number;
	retryBaseMs: number;
	url?: string;
	method?: string;
	/** Called before each wait, so the caller can log without owning the loop. */
	onRetry?: (info: { attempt: number; delay: number; status: number | undefined; error: unknown }) => void;
	jitterFraction?: number;
}

/**
 * Drive `attempt` until it succeeds or the policy in `planRetry` gives up.
 *
 * Success is any outcome with no error and no 4xx/5xx status. On giving up, a
 * transport error is rethrown and an error *response* is returned as-is, so the
 * caller's existing error handling still sees the server's own body.
 *
 * Pure apart from the injected transport and sleeper, so the whole loop — not
 * just the policy it consults — is unit-testable.
 */
export async function runWithRetry<R>(options: RunWithRetryOptions<R>): Promise<R> {
	const { attempt, wait, retryMax, retryBaseMs, url, method, onRetry, jitterFraction } = options;
	for (let i = 0; ; i++) {
		const outcome = await attempt(i);
		const answer = "response" in outcome ? outcome : undefined;
		const error = "error" in outcome ? outcome.error : undefined;
		if (answer && answer.status < 400) return answer.response;

		const status = answer?.status;
		const delay = planRetry({
			attempt: i,
			retryMax,
			retryBaseMs,
			status,
			url,
			method,
			retryAfterMs: answer?.retryAfterMs,
			jitterFraction,
		});
		if (delay === null) {
			if (answer) return answer.response;
			throw error;
		}
		onRetry?.({ attempt: i, delay, status, error });
		await wait(delay);
	}
}

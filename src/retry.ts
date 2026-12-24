/**
 * Sends a request again after a rate limit, a gateway error or no answer, so that
 * one of these does not fail a page in a publish of thousands (F9).
 */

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

/** The most that is added to a wait at random, so that requests do not all return at once. */
const JITTER_MAX_MS = 250;

/** The longest wait a `Retry-After` can ask for, so that a mistaken one cannot stall a publish for an hour. */
const RETRY_AFTER_MAX_MS = 60_000;

/**
 * The wait before retry `retry` (0-based), in milliseconds. It is what the server
 * asked for when that is longer, because an earlier attempt would be refused again.
 */
function retryDelay(retry: number, baseMs: number, retryAfterMs: number): number {
	const wait = Math.max(baseMs * 2 ** retry, Math.min(retryAfterMs, RETRY_AFTER_MAX_MS));
	return wait + Math.floor(Math.random() * JITTER_MAX_MS);
}

/** The milliseconds that a `Retry-After` header asks for, as seconds or as a date. 0 when it asks for nothing. */
function parseRetryAfter(header = ""): number {
	const value = header.trim();
	if (/^\d+$/.test(value)) return Number(value) * 1000;
	return Math.max(0, Date.parse(value) - Date.now()) || 0; // no date gives NaN
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface Answer {
	status: number;
	headers?: Record<string, string>;
}

/** What went wrong, and how long until the next attempt. `retry` is 0-based. */
interface Retry {
	retry: number;
	delay: number;
	/** Undefined when there was no answer. */
	status: number | undefined;
	error: unknown;
}

interface SendOptions {
	policy: RetryPolicy;
	/**
	 * Whether the request may be sent again when it could have been carried out
	 * already: after a gateway error or no answer. After a rate limit it always may.
	 */
	isRepeatable: boolean;
	onRetry: (info: Retry) => void;
	wait?: (ms: number) => Promise<void>;
}

/**
 * Send a request until it gets an answer that another attempt would not change.
 *
 * @returns the last answer, also when it is an error. Throws when the last attempt got none.
 */
export async function sendWithRetry<A extends Answer>(
	send: () => Promise<A>,
	{ policy, isRepeatable, onRetry, wait = sleep }: SendOptions,
): Promise<A> {
	for (let retry = 0; ; retry++) {
		let answer: A | undefined;
		let error: unknown;
		try {
			answer = await send();
		} catch (thrown) {
			error = thrown;
		}
		const status = answer?.status;
		const isTransient = status === 429 || (isRepeatable && [undefined, 502, 503, 504].includes(status));
		if (!isTransient || retry >= policy.retryMax) {
			if (answer) return answer;
			throw error;
		}
		const retryAfter = answer?.headers?.["retry-after"] ?? answer?.headers?.["Retry-After"];
		const delay = retryDelay(retry, policy.retryBaseMs, parseRetryAfter(retryAfter));
		onRetry({ retry, delay, status, error });
		await wait(delay);
	}
}

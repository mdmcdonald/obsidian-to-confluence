import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { sendWithRetry } from "../src/retry";

interface TestAnswer {
	status: number;
	headers?: Record<string, string>;
}
const OK = { status: 200 };
const NO_ANSWER = new Error("socket hang up");

/**
 * What a request comes to when it gets these answers, the last one for good, and
 * the waits before each retry.
 *
 * @param random what `Math.random` returns.
 */
async function send(answers: (TestAnswer | Error)[], { retryMax = 3, isRepeatable = true, random = 0 } = {}) {
	const waits: number[] = [];
	let calls = 0;
	const randomMock = mock.method(Math, "random", () => random);
	try {
		const result = await sendWithRetry<TestAnswer>(
			async () => {
				const answer = answers[Math.min(calls++, answers.length - 1)];
				if (answer instanceof Error) throw answer;
				return answer;
			},
			{
				policy: { retryMax, retryBaseMs: 1000, timeoutMs: 0 },
				isRepeatable,
				onRetry: () => {},
				wait: async (ms) => void waits.push(ms),
			},
		).catch((error: Error) => error);
		assert.equal(calls, waits.length + 1);
		return { result, waits };
	} finally {
		randomMock.mock.restore();
	}
}

test("only a rate limit, a gateway failure and no answer are tried again", async () => {
	for (const status of [429, 502, 503, 504]) {
		assert.deepEqual(await send([{ status }, OK]), { result: OK, waits: [1000] }, `${status}`);
	}
	assert.deepEqual(await send([NO_ANSWER, OK]), { result: OK, waits: [1000] });
	for (const status of [200, 400, 401, 403, 404, 409, 413, 422, 500, 501]) {
		assert.deepEqual(await send([{ status }, OK]), { result: { status }, waits: [] }, `${status}`);
	}
});

test("the wait doubles each time, and the last answer or error is passed on", async () => {
	const down = { status: 503 };
	assert.deepEqual(await send([down]), { result: down, waits: [1000, 2000, 4000] });
	assert.deepEqual(await send([NO_ANSWER], { retryMax: 1 }), { result: NO_ANSWER, waits: [1000] });
	assert.deepEqual(await send([down], { retryMax: 0 }), { result: down, waits: [] });
});

test("what may have been carried out already is only sent again after a rate limit", async () => {
	const once = { isRepeatable: false };
	assert.deepEqual(await send([{ status: 503 }, OK], once), { result: { status: 503 }, waits: [] });
	assert.deepEqual(await send([NO_ANSWER, OK], once), { result: NO_ANSWER, waits: [] });
	assert.deepEqual(await send([{ status: 429 }, OK], once), { result: OK, waits: [1000] });
});

test("the server can ask for a longer wait, up to a minute, and not for a shorter one", async () => {
	mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-09-01T12:00:00Z") });
	try {
		for (const [asked, wait] of [
			["30", 30_000],
			[" 5 ", 5000],
			["3600", 60_000],
			["0", 1000],
			["Tue, 01 Sep 2026 12:00:10 GMT", 10_000],
			["Tue, 01 Sep 2026 11:59:00 GMT", 1000],
			["not a date", 1000],
		] as const) {
			for (const name of ["retry-after", "Retry-After"]) {
				const { waits } = await send([{ status: 429, headers: { [name]: asked } }, OK]);
				assert.deepEqual(waits, [wait], asked);
			}
		}
	} finally {
		mock.timers.reset();
	}
});

test("up to a quarter of a second is added to every wait, so that requests do not all return at once", async () => {
	assert.deepEqual((await send([{ status: 503 }], { random: 0.5 })).waits, [1125, 2125, 4125]);
	const limited = { status: 429, headers: { "retry-after": "30" } };
	assert.deepEqual((await send([limited, OK], { random: 0.5 })).waits, [30_125]);
});

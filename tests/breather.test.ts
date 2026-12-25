import { test } from "node:test";
import assert from "node:assert/strict";

import { breather } from "../src/breather";
import { startPlugin } from "./support/pluginHarness";

/** Whether anything else gets a turn while this is awaited. */
async function givesWay(pause: () => Promise<void>): Promise<boolean> {
	const others = new MessageChannel();
	let hadTurn = false;
	others.port1.onmessage = () => {
		hadTurn = true;
		others.port1.close();
	};
	others.port2.postMessage(undefined);
	await pause();
	const result = hadTurn;
	others.port1.close();
	return result;
}

test("a pause gives everything else a turn, but only when it is time for one", async () => {
	assert.equal(await givesWay(breather(0)), true);
	assert.equal(await givesWay(breather(60_000)), false);
});

test("the time counts from the last pause", async (t) => {
	t.mock.timers.enable({ apis: ["Date"] });
	const pause = breather(50);
	assert.equal(await givesWay(pause), false);
	t.mock.timers.tick(50);
	assert.equal(await givesWay(pause), true);
	assert.equal(await givesWay(pause), false, "it has just paused");
});

test("the check of the links and the search for changed notes pause between two notes", async (t) => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	await h.publish();
	t.mock.timers.enable({ apis: ["Date"] });
	h.onRead = () => t.mock.timers.tick(50);
	const pauses = t.mock.method(globalThis, "MessageChannel").mock;
	for (const run of [() => h.dryRun(), () => h.publish()]) {
		pauses.resetCalls();
		await run();
		assert.equal(pauses.callCount(), 1);
	}
});

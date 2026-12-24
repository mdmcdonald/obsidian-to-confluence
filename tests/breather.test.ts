import { test } from "node:test";
import assert from "node:assert/strict";

import { breather } from "../src/breather";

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

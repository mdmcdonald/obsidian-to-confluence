/** What is in main.js, which is the file that people install. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the plugin holds no address of a feature-flag or telemetry service", () => {
	const bundle = readFileSync("main.js", "utf8");
	assert.match(bundle, /viewpage\.action/, "this is not the plugin");
	for (const service of [/statsig/i, /xp\.atlassian\.com/, /featureassets\.org/, /prodregistryv2/]) {
		assert.doesNotMatch(bundle, service);
	}
});

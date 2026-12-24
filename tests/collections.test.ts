import { test } from "node:test";
import assert from "node:assert/strict";

import { groupBy } from "../src/collections";

test("groups and what is in them keep the order in which they were first seen", () => {
	const groups = groupBy(["pear", "fig", "plum", "apple", "peach"], (word) => word[0]);
	assert.deepEqual(
		[...groups],
		[
			["p", ["pear", "plum", "peach"]],
			["f", ["fig"]],
			["a", ["apple"]],
		],
	);
	assert.deepEqual([...groupBy([], String)], []);
});

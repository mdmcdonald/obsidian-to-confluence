import { test } from "node:test";
import assert from "node:assert/strict";

import { attachmentNameFor } from "../src/attachments";

test("two files with one name get two attachment names, the same ones each time", () => {
	const claimed = new Map<string, string>();
	const names = ["a/x.yaml", "b/x.yaml", "a/x.yaml", "b/x.yaml"].map((path) => attachmentNameFor(path, claimed));
	assert.equal(names[0], "x.yaml");
	assert.match(names[1], /^[0-9a-f]+-x\.yaml$/);
	assert.deepEqual(names.slice(2), names.slice(0, 2));
});

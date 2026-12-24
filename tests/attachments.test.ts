import { test } from "node:test";
import assert from "node:assert/strict";

import { attachmentNameFor, isAssetExtension, joinBaseUrl } from "../src/attachments";

test("two files with one name get two attachment names, the same ones each time", () => {
	const claimed = new Map<string, string>();
	const names = ["a/x.yaml", "b/x.yaml", "a/x.yaml", "b/x.yaml"].map((path) => attachmentNameFor(path, claimed));
	assert.equal(names[0], "x.yaml");
	assert.match(names[1], /^[0-9a-f]+-x\.yaml$/);
	assert.deepEqual(names.slice(2), names.slice(0, 2));
});

test("a file extension matches with or without a dot, in either case", () => {
	assert.ok(isAssetExtension("PDF", ["pdf"]));
	assert.ok(isAssetExtension("pdf", [".PDF"]));
	assert.ok(!isAssetExtension("md", ["pdf"]));
	assert.ok(!isAssetExtension("", [""]));
});

test("the path of a file is encoded in its web address", () => {
	assert.equal(joinBaseUrl("https://git.example.com/v/", "/a b/c#1.py"), "https://git.example.com/v/a%20b/c%231.py");
});

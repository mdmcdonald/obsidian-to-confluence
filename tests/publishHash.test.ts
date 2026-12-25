import { test } from "node:test";
import assert from "node:assert/strict";

import SparkMD5 from "spark-md5";
import { publishHash, type HashedPage } from "../src/publishHash";
import { DEFAULT_SETTINGS, type ObsidianPluginSettings } from "../src/settings";

const PAGE: HashedPage = {
	title: "Radar",
	contents: "Body",
	frontmatter: { id: "kb:Radar", tags: ["hub"] },
	parents: ["r/index.md"],
	files: ["run.py:abc"],
};
const hash = (page: Partial<HashedPage> = {}, settings: Partial<ObsidianPluginSettings> = {}) =>
	publishHash({ ...PAGE, ...page }, { ...DEFAULT_SETTINGS, ...settings });

test("what publishing writes into a note does not change its hash", () => {
	const frontmatter = { tags: ["hub"], "connie-page-id": "7", "connie-publish": true, id: "kb:Radar", position: {} };
	assert.equal(hash({ frontmatter }), hash());
});

test("everything that decides the page or its place changes the hash", () => {
	const changes: Partial<HashedPage>[] = [
		{ title: "Radar 2" },
		{ contents: "Body 2" },
		{ frontmatter: { ...PAGE.frontmatter, tags: [] } },
		{ frontmatter: { ...PAGE.frontmatter, "connie-dont-change-parent-page": true } },
		{ parents: ["folder:Radar"] },
		{ files: ["run.py:def"] },
	];
	const settings: Partial<ObsidianPluginSettings>[] = [
		{ confluenceBaseUrl: "https://other.example.com" },
		{ confluenceParentId: "2" },
		{ latexRendering: "fallback" },
	];
	const hashes = [hash(), ...changes.map((change) => hash(change)), ...settings.map((change) => hash({}, change))];
	assert.equal(new Set(hashes).size, hashes.length);
});

test("the version of the pages that the plugin writes is a part of the hash", (t) => {
	t.mock.method(SparkMD5, "hash", (text: string) => text);
	assert.match(hash(), /^\["dc-storage-v\d+",/);
});

test("settings that do not touch the pages leave the hash alone", () => {
	assert.equal(hash({}, { batchSize: 5, debugLogging: true, onDeletedNote: "trash" }), hash());
});

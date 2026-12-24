import { test } from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_SETTINGS, runSettings, settingsFrom } from "../src/settings";

test("a first start gets the defaults, and changing them does not change the defaults", () => {
	const settings = settingsFrom(null);
	assert.deepEqual(settings, DEFAULT_SETTINGS);
	settings.labelProperties.push("domain");
	settings.panelProperties.pop();
	settings.excludeGlobs.push("x");
	settings.publishedPages["a.md"] = { pageId: "1", hash: "h" };
	assert.deepEqual(settingsFrom(null), DEFAULT_SETTINGS);
});

test("stored settings win, and what is missing or null takes the default", () => {
	const settings = settingsFrom({ batchSize: 5, excludeGlobs: null });
	assert.deepEqual(settings, { ...DEFAULT_SETTINGS, batchSize: 5 });
});

test("a panel that was off stays off", () => {
	const panel = (stored: object) => settingsFrom({ ...stored }).panelProperties;
	assert.deepEqual(panel({ showMetadataPanel: false }), []);
	assert.deepEqual(panel({ showMetadataPanel: true }), DEFAULT_SETTINGS.panelProperties);
	assert.deepEqual(
		panel({ showMetadataPanel: false, panelProperties: ["status"] }),
		["status"],
		"the present one wins",
	);
	assert.deepEqual(panel({ panelProperties: [] }), []);
});

test("the switches and prefixes for labels become lines", () => {
	const labels = (stored: object) => settingsFrom({ ...stored }).labelProperties;
	const mapTaxonomyToLabels = true;
	assert.deepEqual(
		labels({ mapTaxonomyToLabels }),
		["tags", "subject", "type", "document_type"],
		"what was on by default",
	);
	assert.deepEqual(labels({ mapTaxonomyToLabels: false, labelSources: { domain: true } }), ["tags"]);
	const labelSources = { tags: false, subject: false, type: true, domain: true, status: false, lifecycle_phase: true };
	const labelPrefixes = { type: "type-", tags: "never-used-", status: "s-" };
	assert.deepEqual(labels({ mapTaxonomyToLabels, labelSources, labelPrefixes }), [
		"type: type-",
		"document_type: type-",
		"domain",
		"lifecycle_phase",
	]);
	assert.deepEqual(labels({ labelSources }), [], "tags were off");
	assert.deepEqual(labels({ mapTaxonomyToLabels, labelProperties: ["area"] }), ["area"], "the present one wins");
});

/** What becomes of stored settings that are about titles. */
function titlesFrom(stored: object) {
	const { titleSource, removeRepeatedHeading } = settingsFrom({ ...stored });
	return [titleSource, removeRepeatedHeading];
}

test('the old "First header page name" switch becomes the title source, and still removes the heading', () => {
	const old = { firstHeadingPageTitle: true };
	assert.deepEqual(titlesFrom(old), ["first-heading", true]);
	const besideDefaults = { ...old, titleSource: "filename", consumeFirstHeading: "never" };
	assert.deepEqual(titlesFrom(besideDefaults), ["first-heading", true]);
	const besideChoice = { ...old, titleSource: "frontmatter", consumeFirstHeading: "never" };
	assert.deepEqual(titlesFrom(besideChoice), ["frontmatter", false]);
	assert.deepEqual(titlesFrom({ firstHeadingPageTitle: false }), ["filename", false]);
});

test("the choice for the first heading becomes on or off", () => {
	const removes = (stored: object) => titlesFrom(stored)[1];
	assert.deepEqual(
		["never", "when-matching", "always", null].map((consumeFirstHeading) => removes({ consumeFirstHeading })),
		[false, true, true, true],
	);
	assert.equal(removes({ consumeFirstHeading: "always", removeRepeatedHeading: false }), false, "the present one wins");
});

test("files that were attached still are, and files that are kept elsewhere are not", () => {
	const attaches = (stored: object) => settingsFrom({ ...stored }).attachLinkedFiles;
	assert.deepEqual(
		["attach", "text", "base-url"].map((assetLinkMode) => attaches({ assetLinkMode })),
		[true, false, false],
	);
	assert.equal(attaches({ assetLinkMode: "attach", attachLinkedFiles: false }), false, "the present setting wins");
});

test("a root landing note that had no effect, because folders had no pages, does not get one", () => {
	const stored = { publishRootLanding: true, preserveFolderStructure: false };
	assert.equal(settingsFrom(stored).publishRootLanding, false);
	assert.equal(settingsFrom({ ...stored, preserveFolderStructure: true }).publishRootLanding, true);
});

test("a choice that does not exist any more takes the default", () => {
	const gone = { onDeletedNote: "archive", titleSource: "path", latexRendering: "katex" };
	assert.deepEqual(settingsFrom(gone), DEFAULT_SETTINGS);
	const chosen = { onDeletedNote: "trash", titleSource: "filename", latexRendering: "fallback" } as const;
	assert.deepEqual(settingsFrom(chosen), { ...DEFAULT_SETTINGS, ...chosen });
});

test("only known settings are kept, so the name and password of an earlier version are not", () => {
	const settings = settingsFrom({
		atlassianUserName: "publisher",
		atlassianPassword: "secret",
		usePersonalAccessToken: false,
		contentRoot: "/",
		accessToken: "pat",
		lastPublishedAt: 1,
		lastPublishSucceeded: 2,
		lastPublishFailed: 3,
	});
	assert.deepEqual(settings, {
		...DEFAULT_SETTINGS,
		accessToken: "pat",
		lastPublishedAt: 1,
		lastPublishSucceeded: 2,
		lastPublishFailed: 3,
	});
});

test("a publish uses the typed settings without stray spaces and slashes", () => {
	const typed = {
		...DEFAULT_SETTINGS,
		confluenceBaseUrl: " https://confluence.example.test/wiki/ ",
		confluenceParentId: " 123\n",
		accessToken: " pat\n",
	};
	assert.partialDeepStrictEqual(runSettings(typed), {
		confluenceBaseUrl: "https://confluence.example.test/wiki",
		confluenceParentId: "123",
		accessToken: "pat",
	});
	assert.equal(typed.accessToken, " pat\n", "what the author typed stays as it is");
});

test("records of folder pages, which no note backs, are dropped", () => {
	const record = { pageId: "1", hash: "h" };
	const { publishedPages } = settingsFrom({ publishedPages: { "a.md": record, "__folder__/A": record } });
	assert.deepEqual(publishedPages, { "a.md": record });
});

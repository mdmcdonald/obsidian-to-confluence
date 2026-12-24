import { test } from "node:test";
import assert from "node:assert/strict";

import { startPlugin } from "./support/pluginHarness";

const kinds = (results: { diagnostics?: { kind: string; sourcePath: string }[] }) =>
	(results.diagnostics ?? []).map((d) => `${d.kind}: ${d.sourcePath}`);

test("two notes with the same connie-title are both published", async () => {
	const h = await startPlugin({
		"Docs/a.md": { frontmatter: { "connie-title": "Overview" }, body: "First" },
		"Docs/b.md": { frontmatter: { "connie-title": "Overview" }, body: "Second" },
		"Docs/c.md": "See [[a]]",
	});
	const results = await h.publish();
	assert.deepEqual(results.failedFiles, []);
	const [a, b] = results.renamedFiles.map((r) => r.renamedTitle);
	assert.match(h.dc.page(a).body, /First/);
	assert.match(h.dc.page(b).body, /Second/);
	assert.match(h.dc.page("c").body, new RegExp(`ri:content-title="${a.replace(/[()]/g, "\\$&")}"`));
	assert.equal(h.frontmatter("Docs/a.md")?.["connie-title"], "Overview", "the note keeps what its author wrote");
});

test("a folder with two landing notes is reported after a publish", async () => {
	const h = await startPlugin({ "Docs/A/index.md": "I", "Docs/A/README.md": "R", "Docs/b.md": "B" });
	assert.deepEqual(kinds(await h.publish()), ["landing-conflict: Docs/A/index.md"]);
});

test("a note saved on Windows gets its title from its heading, and loses the heading once", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "# Radar basics\r\n\r\nText\r\n", "Docs/b.md": "B" },
		{ titleSource: "first-heading", consumeFirstHeading: "when-matching" },
	);
	await h.publish();
	assert.equal(h.dc.page("Radar basics").body, "<p>Text</p>");
});

test("a heading that repeats the title goes, though the title had to be made unique", async () => {
	const h = await startPlugin(
		{ "Docs/x/a.md": "# Overview\n\nOne", "Docs/y/b.md": "# Overview\n\nTwo" },
		{ titleSource: "first-heading", consumeFirstHeading: "when-matching" },
	);
	const results = await h.publish();
	for (const { renamedTitle } of results.renamedFiles) assert.doesNotMatch(h.dc.page(renamedTitle).body, /<h1>/);
	assert.equal(results.renamedFiles.length, 2);
});

test("text between two horizontal rules at the top of a note is published", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": { frontmatter: { id: 1 }, body: "---\nBetween the rules\n\n---\n\nAfter\n" }, "Docs/b.md": "B" },
		{ showMetadataPanel: false },
	);
	await h.publish();
	assert.match(h.dc.page("a").body, /Between the rules/);
	assert.match(h.dc.page("a").body, /After/);
});

test("links in frontmatter are only checked when the panel shows them", async () => {
	const notes = { "Docs/a.md": { frontmatter: { parent: "[[Ghost]]", note: "[x](gone.md)" } }, "Docs/b.md": "B" };
	const shown = await startPlugin(notes);
	assert.deepEqual(kinds(await shown.publish()), ["target-not-in-vault: Docs/a.md"]);
	const hidden = await startPlugin(notes, { showMetadataPanel: false });
	assert.deepEqual(kinds(await hidden.publish()), []);
});

test("notes that share a title are reported when they may not be renamed", async () => {
	const h = await startPlugin({ "Docs/x/a.md": "1", "Docs/y/a.md": "2" }, { deduplicateTitles: false });
	const report = await h.dryRun();
	assert.deepEqual(kinds(report), ["title-not-unique: Docs/x/a.md", "title-not-unique: Docs/y/a.md"]);
});

test("a publish of one note from an empty folder says what is wrong", async () => {
	const h = await startPlugin({ "Docs/a.md": { frontmatter: { "connie-publish": false } } });
	const { failedFiles } = await h.publish("Docs/a.md");
	assert.match(failedFiles[0].reason, /connie-publish: false/);
});

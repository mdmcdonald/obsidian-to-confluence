/** Which notes a publish picks up, driven through the real plugin. */
import { test } from "node:test";
import assert from "node:assert/strict";

import { publishedPaths, shown, startPlugin } from "./support/pluginHarness";

test("publishing a note does not turn it into an opt-in", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Other/b.md": { frontmatter: { "connie-publish": true } } });
	await h.publish();
	assert.deepEqual(Object.keys(h.frontmatter("Docs/a.md") ?? {}), ["connie-page-id"]);
	assert.equal(h.frontmatter("Other/b.md")?.["connie-publish"], true, "the author's own opt-in stays");
});

test("an exclusion pattern added later applies to a note that was already published", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/_drafts/d.md": "D" }, { onDeletedNote: "trash" });
	await h.publish();
	await h.configure({ excludeGlobs: ["_drafts/"] });
	await h.publish();
	assert.deepEqual(h.dc.trashedTitles(), ["d"]);
});

test("pages of notes outside a changed publish folder are left alone and stay tracked", async () => {
	const h = await startPlugin({ "Docs/One/a.md": "A", "Docs/Two/b.md": "B" }, { onDeletedNote: "trash" });
	await h.publish();
	await h.configure({ folderToPublish: "Docs/One" });

	const results = await h.publish(undefined, true);

	assert.ok(!publishedPaths(results).includes("Docs/Two/b.md"));
	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.ok(h.plugin.settings.publishedPages["Docs/Two/b.md"]);
});

test("a note moved out of the publish folder stops publishing, and its page is left alone", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { onDeletedNote: "trash" });
	await h.publish();
	h.move("Docs/b.md", "Archive/b.md");
	const results = await h.publish(undefined, true);
	assert.deepEqual(publishedPaths(results), ["Docs/a.md"]);
	assert.deepEqual(h.dc.trashedTitles(), []);
});

test("a note Obsidian has not indexed yet keeps its page", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { onDeletedNote: "trash" });
	await h.publish();
	h.unindexed.add("Docs/b.md");
	await h.publish();
	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.ok(h.plugin.settings.publishedPages["Docs/b.md"]);
});

test("nothing is published when the exclusion list file cannot be used", async () => {
	for (const list of [undefined, "drafts:\n  - _drafts/"]) {
		const h = await startPlugin({ "Docs/a.md": "A" }, { excludeListFile: "exclude.yaml" });
		if (list !== undefined) h.write("exclude.yaml", list);
		await assert.rejects(h.publish(), /Exclusion list file exclude\.yaml: .*Nothing was published/);
		assert.deepEqual(h.dc.titles(), ["Home"]);

		const report = await h.dryRun();
		assert.deepEqual(
			report.diagnostics.map((d) => d.kind),
			["setting-unusable"],
		);
	}
});

test("a pattern that cannot be read stops the publish, instead of letting its notes through", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/drafts/d.md": "D" }, { excludeGlobs: ["[z-a]*", "drafts/"] });
	await assert.rejects(h.publish(), /Exclusion patterns: \[z-a\]\* cannot be read\. Nothing was published/);
	assert.deepEqual(h.dc.titles(), ["Home"]);
	assert.deepEqual(
		(await h.dryRun()).diagnostics.map(({ kind, subject, detail }) => [kind, subject, detail]),
		[["setting-unusable", "Exclusion patterns", "[z-a]* cannot be read"]],
	);
	// Which notes are published decides titles and folders, also for one note.
	await assert.rejects(h.publish("Docs/a.md"), /Nothing was published/);
});

test("a note that cannot be read is held back, and the others are published", async () => {
	for (const titleSource of ["filename", "first-heading"] as const) {
		const h = await startPlugin(
			{ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/Sub/README.md": "S", "Docs/Sub/c.md": "C" },
			{ titleSource },
		);
		h.unreadable.add("Docs/b.md");
		h.unreadable.add("Docs/Sub/README.md");
		const results = await h.publish();
		assert.deepEqual(publishedPaths(results).sort(), ["Docs/Sub/c.md", "Docs/a.md"]);
		const reported = [
			...results.failedFiles.map(({ fileName }) => fileName),
			...(results.diagnostics ?? []).map(({ sourcePath }) => sourcePath),
		];
		assert.deepEqual(reported.sort(), ["Docs/Sub/README.md", "Docs/b.md"]);
		assert.deepEqual(h.dc.breadcrumb("c"), ["Home", "Sub", "c"]);
	}
});

test("a page id that cannot be written into its note is reported, and written next time", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	h.readOnly.add("Docs/b.md");
	const results = await h.publish();
	assert.equal(results.filesUploadResult.length, 2);
	assert.deepEqual(
		results.diagnostics?.map(({ kind, sourcePath }) => [kind, sourcePath]),
		[["page-id-not-saved", "Docs/b.md"]],
	);
	h.readOnly.clear();
	assert.deepEqual(publishedPaths(await h.publish()), ["Docs/b.md"]);
	assert.equal(h.pageId("Docs/b.md"), h.dc.page("b").id);
});

test("a check that breaks off is not shown as a failed publish", async () => {
	const h = await startPlugin({ "Docs/a.md": "A" });
	h.plugin.runDryRun = async () => {
		throw new Error("No room");
	};
	await h.run("check-links");
	assert.deepEqual(shown.modals, []);
	assert.equal(shown.notices.at(-1), "Could not check the links and titles: No room");
});

test("only the terms in the label vocabulary become labels", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": { frontmatter: { tags: ["radar", "ad hoc"] } }, "vocabulary.yaml": 'allowed: ["Radar", "lidar"]' },
		{ labelAllowlistFile: "vocabulary.yaml" },
	);
	await h.publish();
	assert.deepEqual([...h.dc.page("a").labels], ["radar"]);
});

test("a missing label vocabulary is reported and labels are left unfiltered", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": { frontmatter: { tags: ["radar"] } } },
		{ labelAllowlistFile: "vocabulary.yaml" },
	);
	const results = await h.publish();
	assert.deepEqual([...h.dc.page("a").labels], ["radar"]);
	assert.deepEqual(
		results.diagnostics?.map((d) => `${d.kind} ${d.sourcePath}`),
		["setting-unusable (settings)"],
	);
});

test("publishing one note that is held back says why", async () => {
	const h = await startPlugin(
		{
			"Docs/off.md": { frontmatter: { "connie-publish": false } },
			"Docs/_drafts/d.md": "D",
			"Other/o.md": "O",
			"Docs/Sketch.excalidraw.md": "{}",
		},
		{ excludeGlobs: ["_drafts/"] },
	);
	const reasonFor = async (path: string) => (await h.publish(path)).failedFiles.map((f) => f.reason).join();
	assert.match(await reasonFor("Docs/off.md"), /connie-publish: false/);
	assert.match(await reasonFor("Docs/_drafts/d.md"), /exclusion pattern/);
	assert.match(await reasonFor("Other/o.md"), /outside "Folder to publish"/);
	assert.match(await reasonFor("Docs/Sketch.excalidraw.md"), /drawing/);
	assert.deepEqual(h.dc.titles(), ["Home"]);
});

test("a page deleted in Confluence is recreated, and the note stays published", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	await h.publish();
	h.dc.pages.delete(h.pageId("Docs/b.md"));
	h.edit("Docs/b.md", "B again");

	await h.publish(); // finds the page gone, and forgets its id
	assert.equal(h.frontmatter("Docs/b.md")?.["connie-publish"], undefined);
	await h.publish();

	assert.match(h.dc.page("b").body, /B again/);
});

test("the enable and disable commands write only what is needed", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/_drafts/d.md": "D", "Other/o.md": "O", "Docs/Sketch.excalidraw.md": "{}" },
		{ excludeGlobs: ["_drafts/"] },
	);
	const choice = (path: string) => h.frontmatter(path)?.["connie-publish"];

	assert.equal(await h.command("enable-publishing", "Docs/a.md"), false, "already published");
	assert.equal(await h.command("disable-publishing", "Docs/a.md"), true);
	assert.equal(choice("Docs/a.md"), false);
	assert.equal(await h.command("disable-publishing", "Docs/a.md"), false, "already off");
	assert.equal(await h.command("enable-publishing", "Docs/a.md"), true);
	assert.equal(choice("Docs/a.md"), undefined, "the folder publishes it without a key");

	for (const path of ["Docs/_drafts/d.md", "Other/o.md"]) {
		assert.equal(await h.command("enable-publishing", path), true);
		assert.equal(choice(path), true, path);
		assert.equal(await h.command("enable-publishing", path), false, "published now");
	}
	assert.equal(await h.command("enable-publishing", "Docs/Sketch.excalidraw.md"), false);
});

test("the dry run lists notes that override an exclusion", async () => {
	const h = await startPlugin(
		{
			"Docs/_drafts/kept.md": { frontmatter: { "connie-publish": true } },
			"Docs/_drafts/held.md": "H",
			"Docs/off.md": { frontmatter: { "connie-publish": false } },
			"Templates/off.md": { frontmatter: { "connie-publish": false } },
		},
		{ excludeGlobs: ["# drafts", "_drafts/"] },
	);
	const result = await h.dryRun();
	assert.deepEqual(result.overruledExclusions, ["Docs/_drafts/kept.md"]);
	assert.equal(result.counts.excludedByPattern, 1);
	assert.equal(result.counts.optedOut, 1, "notes outside the publish folder are not counted");
	assert.deepEqual(h.dc.requests, []);
});

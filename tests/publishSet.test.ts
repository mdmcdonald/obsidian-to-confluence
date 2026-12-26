/** Which notes a publish picks up, driven through the real plugin. */
import { test } from "node:test";
import assert from "node:assert/strict";

import { failedPaths, problemsOf, publishedPaths, shown, startPlugin } from "./support/pluginHarness";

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

test("the patterns in the settings and those in the list file are used together", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/_drafts/d.md": "D", "Docs/old/o.md": "O", "exclude.txt": "old/" },
		{ excludeGlobs: ["_drafts/"], excludeListFile: "exclude.txt" },
	);
	await h.publish();
	assert.deepEqual(h.dc.titles(), ["Home", "a"]);
});

test("a list in a published note still works when the plugin has written the page id into it", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/list.md": "drafts/", "Docs/drafts/d.md": "D" },
		{ excludeListFile: "Docs/list.md" },
	);
	await h.publish();
	await h.publish();
	assert.ok(h.frontmatter("Docs/list.md")?.["connie-page-id"]);
	assert.deepEqual(h.dc.titles(), ["Home", "a", "list"]);
});

test("the enable and disable commands follow the list file when it changes", async () => {
	const h = await startPlugin(
		{ "Docs/_drafts/d.md": "D", "exclude.txt": "old/", "new.txt": "_drafts/" },
		{ excludeListFile: "/exclude.txt" },
	);
	const canEnable = async (): Promise<boolean> => {
		await new Promise((resolve) => setImmediate(resolve));
		const offered = await h.command("enable-publishing", "Docs/_drafts/d.md");
		if (offered) assert.equal(h.frontmatter("Docs/_drafts/d.md")?.["connie-publish"], true);
		h.setFrontmatter("Docs/_drafts/d.md", (fm) => delete fm["connie-publish"]);
		assert.equal(await h.command("disable-publishing", "Docs/_drafts/d.md"), !offered);
		h.setFrontmatter("Docs/_drafts/d.md", (fm) => delete fm["connie-publish"]);
		return offered;
	};
	assert.equal(await canEnable(), false);
	h.write("exclude.txt", "_drafts/");
	assert.equal(await canEnable(), true, "changed");
	h.remove("exclude.txt");
	assert.equal(await canEnable(), false, "deleted");
	h.write("exclude.txt", "_drafts/");
	assert.equal(await canEnable(), true, "created");
	h.move("exclude.txt", "old.txt");
	assert.equal(await canEnable(), false, "given another name");
	h.move("new.txt", "exclude.txt");
	assert.equal(await canEnable(), true, "put in place");
});

test("a note that is moved, deleted or withdrawn while the check runs is not called a problem", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/c.md": "C", "Docs/e.md": "E" },
		{ titleSource: "filename" },
	);
	h.onRead = () => {
		h.onRead = undefined;
		h.remove("Docs/b.md");
		h.move("Docs/c.md", "Docs/d.md");
		h.write("Docs/e.md", { frontmatter: { "connie-publish": false }, body: "E" });
	};
	assert.deepEqual(problemsOf(await h.dryRun()), []);
});

test("the check names a note whose properties only Obsidian can read, as a publish does", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "---\ntags: [x]\n----\nText\n\n---\n\nmore" });
	assert.deepEqual(failedPaths(await h.publish()), ["Docs/b.md"]);
	assert.deepEqual(problemsOf(await h.dryRun()), ["not-converted: Docs/b.md"]);
});

test("disabling the plugin stops a check, and no report is written", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { titleSource: "filename" });
	const read: string[] = [];
	h.onRead = (path) => {
		read.push(path);
		h.plugin.onunload();
	};
	await h.run("check-links");
	assert.deepEqual(read, ["Docs/a.md"]);
	assert.match(shown.notices.at(-1) ?? "", /^Could not check the links and titles: the plugin was turned off/);
	assert.throws(() => h.frontmatter("_confluence-check.md"), /No vault file/);
});

test("pages of notes outside a changed publish folder are left alone and stay tracked", async () => {
	const h = await startPlugin({ "Docs/One/a.md": "A", "Docs/Two/b.md": "B" }, { onDeletedNote: "trash" });
	await h.publish();
	await h.configure({ folderToPublish: "Docs/One" });

	const results = await h.publish(undefined, true);

	assert.ok(!publishedPaths(results).includes("Docs/Two/b.md"));
	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.ok(h.plugin.history.publishedPages["Docs/Two/b.md"]);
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
	assert.ok(h.plugin.history.publishedPages["Docs/b.md"]);
});

test("the check names the notes that Obsidian has not indexed yet", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/_drafts/d.md": "D" },
		{ excludeGlobs: ["_drafts/"] },
	);
	for (const path of ["Docs/b.md", "Docs/_drafts/d.md"]) h.unindexed.add(path);
	h.unreadable.add("Docs/b.md");
	assert.deepEqual(problemsOf(await h.dryRun()), ["note-unreadable: Docs/b.md"]);
	const { failedFiles, diagnostics } = await h.publish();
	assert.deepEqual([failedFiles.map(({ fileName }) => fileName), diagnostics], [["Docs/b.md"], []]);
});

test("nothing is published when the exclusion list file cannot be used", async () => {
	for (const list of [undefined, "drafts:\n  - _drafts/"]) {
		const h = await startPlugin({ "Docs/a.md": "A" }, { excludeListFile: "exclude.yaml" });
		if (list !== undefined) h.write("exclude.yaml", list);
		await assert.rejects(h.publish(), /Exclusion list file exclude\.yaml: .*Nothing was published/);
		assert.deepEqual(h.dc.titles(), ["Home"]);

		assert.deepEqual(problemsOf(await h.dryRun()), ["setting-unusable: (settings)"]);
	}
});

test("a pattern that cannot be read stops the publish, instead of letting its notes through", async () => {
	const advice = "Only if a name itself has the special character, write ? in place of it";
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/drafts/d.md": "D" }, { excludeGlobs: ["[z-a]*", "drafts/"] });
	await assert.rejects(h.publish(), /Exclusion patterns: cannot read "\[z-a\]\*" .*\. Nothing was published/);
	assert.deepEqual(h.dc.titles(), ["Home"]);
	assert.deepEqual(
		(await h.dryRun()).diagnostics.map(({ kind, subject, detail }) => [kind, subject, detail]),
		[
			[
				"setting-unusable",
				"Exclusion patterns",
				`cannot read "[z-a]*" as a pattern, such as drafts/ or *.md. ${advice}`,
			],
		],
	);
	// Which notes are published decides titles and folders, also for one note.
	await assert.rejects(h.publish("Docs/a.md"), /Nothing was published/);

	h.write("Lists/exclude.md", "- drafts/\n- old/");
	await h.configure({ excludeGlobs: ["drafts/"], excludeListFile: "Lists/exclude.md" });
	await assert.rejects(h.publish(), /list file Lists\/exclude\.md: cannot read "- drafts\/", "- old\/" as a pattern/);
	await h.configure({ excludeGlobs: ["Work\\drafts"] });
	await assert.rejects(
		h.publish(),
		/cannot read "Work\\\\drafts" as a pattern, .* Write \/ in place of \\\. If it stands before/,
	);
	await h.configure({ excludeGlobs: ["- a/"] });
	await assert.rejects(
		h.publish(),
		/Exclusion patterns: cannot read "- a\/" as a pattern/,
		"only the line in the settings",
	);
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
		const reported = [...failedPaths(results), ...results.diagnostics.map(({ sourcePath }) => sourcePath)];
		assert.deepEqual(reported.sort(), ["Docs/Sub/README.md", "Docs/b.md"]);
		assert.deepEqual(h.dc.breadcrumb("c"), ["Home", "Sub", "c"]);
	}
});

test("a note that cannot be read is reported exactly when it would have been published", async () => {
	const optedIn = { frontmatter: { "connie-publish": true } };
	for (const titleSource of ["filename", "first-heading"] as const) {
		const h = await startPlugin(
			{
				"Docs/a.md": "A",
				"Docs/_drafts/in.md": optedIn,
				"Docs/_drafts/out.md": "O",
				"Other/in.md": optedIn,
				"Other/out.md": "O",
			},
			{ titleSource, excludeGlobs: ["_drafts/"] },
		);
		h.write("Docs/drawing.excalidraw.md", "---\ntitle: Part 2: more\n---\nX");
		for (const path of ["Docs/_drafts/in.md", "Docs/_drafts/out.md", "Other/in.md", "Other/out.md"])
			h.unreadable.add(path);
		const results = await h.publish();
		const reported = [...failedPaths(results), ...results.diagnostics.map(({ sourcePath }) => sourcePath)];
		assert.deepEqual(reported.sort(), ["Docs/_drafts/in.md", "Other/in.md"], titleSource);
	}
});

test("a page id that cannot be written into its note is reported, and written next time", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	h.readOnly.add("Docs/b.md");
	const results = await h.publish();
	assert.equal(results.published.length, 2);
	assert.deepEqual(problemsOf(results), ["page-id-not-saved: Docs/b.md"]);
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
	h.write("Docs/new.md", "N");
	h.unindexed.add("Docs/new.md");
	assert.match(await reasonFor("Docs/new.md"), /^Obsidian has not indexed this note yet/);
	assert.deepEqual(h.dc.titles(), ["Home"]);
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
			"Docs/a.md": "A",
			"Docs/_drafts/kept.md": { frontmatter: { "connie-publish": true } },
			"Docs/_drafts/held.md": "H",
			"Docs/off.md": { frontmatter: { "connie-publish": false } },
			"Templates/off.md": { frontmatter: { "connie-publish": false } },
		},
		{ excludeGlobs: ["# drafts/ and such", "_drafts/"] },
	);
	const result = await h.dryRun();
	assert.deepEqual(problemsOf(result), []);
	assert.deepEqual(result.overruledExclusions, ["Docs/_drafts/kept.md"]);
	assert.equal(result.counts.excludedByPattern, 1);
	assert.equal(result.counts.optedOut, 1, "notes outside the publish folder are not counted");
	assert.deepEqual(h.dc.requests, []);
});

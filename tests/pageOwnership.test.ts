import { test } from "node:test";
import assert from "node:assert/strict";

import { failedPaths, failure, MockDataCenter, problemsOf, publishedPaths, startPlugin } from "./support/pluginHarness";
import { setTransport } from "./support/obsidianStub";

test("a new note under a renamed note's old name gets a page of its own", async () => {
	const h = await startPlugin({ "Docs/Plan.md": "The old plan", "Docs/z.md": "Z" });
	await h.publish();
	const id = h.pageId("Docs/Plan.md");
	h.move("Docs/Plan.md", "Docs/Plan 2025.md");
	h.write("Docs/Plan.md", "A new plan");

	const results = await h.publish();

	assert.deepEqual(results.failedFiles, []);
	assert.equal(h.dc.page("Plan 2025").id, id);
	assert.match(h.dc.page("Plan 2025").body, /The old plan/);
	assert.match(h.dc.page("Plan").body, /A new plan/);
	assert.equal((await h.publish()).skipped, 3);
});

test("a copied note does not overwrite the original's page", async () => {
	const h = await startPlugin({ "Docs/Note.md": "Original", "Docs/z.md": "Z" });
	await h.publish();
	h.write("Docs/Note 1.md", { frontmatter: { "connie-page-id": h.pageId("Docs/Note.md") }, body: "Copy" });

	const results = await h.publish();
	assert.deepEqual(failedPaths(results), ["Docs/Note 1.md"]);
	assert.match(results.failedFiles[0].reason, /belongs to "Docs\/Note\.md"/);
	assert.match(h.dc.page("Note").body, /Original/);

	h.setFrontmatter("Docs/Note 1.md", (fm) => delete fm["connie-page-id"]);
	await h.publish();
	assert.match(h.dc.page("Note 1").body, /Copy/);
});

test("a copy with the same file name does not take the original's page, although it comes first", async () => {
	const h = await startPlugin({ "Docs/B/note.md": "Original", "Docs/A/x.md": "X" });
	await h.publish();
	const id = h.pageId("Docs/B/note.md");
	h.write("Docs/A/note.md", { frontmatter: { "connie-page-id": id }, body: "Copy" });
	assert.deepEqual(failedPaths(await h.publish()), ["Docs/A/note.md"]);
	assert.match(h.dc.pages.get(id)!.body, /Original/);
});

test("two notes that swap names are told how to get out of it", async () => {
	const h = await startPlugin({ "Docs/One.md": "1", "Docs/Two.md": "2" });
	await h.publish();
	h.move("Docs/One.md", "Docs/tmp.md");
	h.move("Docs/Two.md", "Docs/One.md");
	h.move("Docs/tmp.md", "Docs/Two.md");
	const { failedFiles } = await h.publish();
	assert.equal(failedFiles.length, 2);
	for (const { reason } of failedFiles) assert.match(reason, /give one of them a third title, publish, and change it/);
});

test("a page deleted in Confluence is made again, without failing the rest of the batch", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/c.md": "C" });
	await h.publish();
	h.dc.trash(h.dc.page("b"));
	const results = await h.publish(undefined, true);
	assert.deepEqual(results.failedFiles, []);
	assert.match(h.dc.page("b").body, /B/);
	assert.equal(h.pageId("Docs/b.md"), h.dc.page("b").id);
});

test("after the server changes, notes are published there and unrelated pages are left alone", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/c.md": "C" }, { onDeletedNote: "trash" });
	await h.publish();
	const ids = ["a", "b"].map((note) => h.pageId(`Docs/${note}.md`));
	// The new server has other pages under the ids that `a` and the deleted `b` had.
	const production = new MockDataCenter();
	for (const id of ids) production.addPage({ id, title: `Runbook ${id}`, body: "Theirs" });
	setTransport(production.transport);
	await h.configure({ confluenceBaseUrl: "https://production.example.test/" });
	h.remove("Docs/b.md");

	const results = await h.publish();

	assert.deepEqual(publishedPaths(results), ["Docs/a.md", "Docs/c.md"]);
	assert.deepEqual(production.trashedTitles(), []);
	for (const id of ids) assert.equal(production.page(`Runbook ${id}`).body, "Theirs");
	assert.equal(h.pageId("Docs/a.md"), production.page("a").id);
});

test("a note with unreadable properties is reported, and neither published nor allowed to break its batch", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/c.md": "C" },
		{ onDeletedNote: "trash", excludeGlobs: ["_templates/"] },
	);
	await h.publish();
	h.write("Docs/b.md", "---\ntitle: Radar: an overview\nconnie-publish: false\n---\nPrivate");
	for (const path of ["Private/x.md", "Docs/_templates/t.md"]) h.write(path, "---\ntitle: Not: ours\n---\nX");
	h.edit("Docs/a.md", "A again");

	const results = await h.publish();

	assert.deepEqual(publishedPaths(results), ["Docs/a.md"]);
	assert.deepEqual(results.failedFiles, []);
	assert.deepEqual(problemsOf(results), ["note-unreadable: Docs/b.md"]);
	assert.match(results.diagnostics[0].subject, /^Nested mappings .* at line 1, column 8$/);
	assert.doesNotMatch(h.dc.page("b").body, /Private/, "its page is left as it was");
});

test("a note whose properties are no list of names and values is held back, and its text is kept", async () => {
	for (const block of ["connie-publish:false", "- connie-publish: false", "2024"]) {
		const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": `---\n${block}\n---\nPrivate` });
		assert.equal((await h.dryRun()).counts.publishablePages, 1, block);
		const results = await h.publish();
		assert.deepEqual(h.dc.titles(), ["Home", "a"], block);
		assert.deepEqual(problemsOf(results), ["note-unreadable: Docs/b.md"], block);
		assert.match(h.text("Docs/b.md"), new RegExp(block), block);
	}
});

test("only the lines of the two properties count in a block that cannot be read", async () => {
	for (const [line, isPrivate] of [
		...["false", '"false"', "no", "Off"].map((choice) => [`connie-publish: ${choice}`, true] as const),
		["old-connie-publish: false", false],
		['connie-publish: "no', false],
	] as const) {
		const h = await startPlugin({ "Docs/A/x.md": "X", "Docs/b.md": `---\n${line}\ntitle: Part 2: more\n---\nB` });
		const results = await h.publish();
		assert.deepEqual(problemsOf(results), ["note-unreadable: Docs/b.md"], line);
		// A note that would be published counts for the top of the page tree.
		assert.deepEqual(h.dc.breadcrumb("x"), isPrivate ? ["Home", "x"] : ["Home", "A", "x"], line);
	}
});

test("a space after the dashes around the properties changes nothing", async () => {
	const h = await startPlugin(
		{
			"Docs/a.md": { frontmatter: { tags: ["radar"] }, body: "A" },
			"Docs/b.md": "--- \nconnie-publish: false\n---\nB",
		},
		{ labelProperties: ["tags"] },
	);
	assert.deepEqual(failedPaths(await h.publish()), ["Docs/b.md"], "not published without its properties");
	const page = h.dc.page("a");
	for (const space of [" ", "\t"]) {
		h.write("Docs/a.md", `---\nconnie-page-id: "${page.id}"\ntags: [radar]\n---${space}\nA${space}\n\n---\n\nMore`);
		await h.publish("Docs/a.md");
		assert.deepEqual([...page.labels], ["radar"]);
		assert.equal(page.body, "<p>A</p><hr /><p>More</p>");
	}
});

test("the page id goes into the properties of a note, also when a space follows their dashes", async () => {
	const h = await startPlugin(
		{
			"Docs/a.md": "---\ntitle: Alpha\ntags: [radar]\n--- \nText",
			"Docs/Sub/README.md": "---\t\nconnie-publish: false\n---\nPRIVATE",
			"Docs/Sub/x.md": "X",
			"Docs/b.md": "--- \n---\nB",
		},
		{ labelProperties: ["tags"] },
	);
	await h.publish();
	h.edit("Docs/a.md", "Text again");
	h.write("Docs/b.md", `${h.text("Docs/b.md")} again`);
	await h.publish();
	assert.deepEqual(h.dc.titles(), ["Alpha", "Home", "Sub", "b", "x"]);
	assert.equal(h.dc.page("b").body, "<hr /><hr /><p>B again</p>", "for Obsidian these are two rules");
	const page = h.dc.page("Alpha");
	assert.deepEqual([page.body, [...page.labels]], ["<p>Text again</p>", ["radar"]]);
	assert.doesNotMatch(h.dc.page("Sub").body, /PRIVATE/);
	assert.equal(h.frontmatter("Docs/Sub/README.md")?.["connie-publish"], false);
});

test("a block that is no properties is never replaced by the page id", async () => {
	for (const [space, block] of [
		[" ", "# Meeting notes"],
		[" ", "Meeting notes"],
		["", "Meeting notes"],
		[" ", "connie-publish:false"],
		["", "connie-publish:false"],
	]) {
		const note = `---${space}\n${block}\n---${space}\nPRIVATE`;
		const h = await startPlugin({ "Docs/Sub/README.md": note, "Docs/Sub/x.md": "X", "Docs/z.md": "Z" });
		for (let run = 0; run < 3; run++) await h.publish();
		assert.ok(h.text("Docs/Sub/README.md").endsWith(note), "the text of the author stays");
		if (block.startsWith("#")) assert.match(h.dc.page("Meeting notes").body, /^<hr \/><hr \/><p>PRIVATE/);
		else assert.doesNotMatch(h.dc.page("Sub").body, /PRIVATE/, block);
		await h.command("disable-publishing", "Docs/Sub/README.md");
		assert.ok(h.text("Docs/Sub/README.md").endsWith(note));
	}
});

test("the text below a block of comments stays when the page id takes their place", async () => {
	for (const space of ["", " ", "\t"]) {
		const h = await startPlugin({ "Docs/a.md": `---\n# why\n---${space}\nIntro\n\n---\n\nRest` });
		for (let run = 0; run < 3; run++) {
			await h.publish();
			assert.equal(h.dc.page("a").body, "<p>Intro</p><hr /><p>Rest</p>");
		}
		assert.match(h.text("Docs/a.md"), /^---\nconnie-page-id: "\d+"\n---\nIntro\n\n---\n\nRest$/);
	}
});

test("a heading that would become a comment in the properties stays, and the results say why", async () => {
	const note = "--- \n# Meeting\nDate: 3 May\n---\nText";
	const h = await startPlugin({ "Docs/a.md": note, "Docs/z.md": "Z" });
	for (let run = 0; run < 2; run++) {
		const { diagnostics } = await h.publish(undefined, true);
		assert.deepEqual(
			diagnostics.map(({ kind, sourcePath }) => [kind, sourcePath]),
			[["page-id-not-saved", "Docs/a.md"]],
		);
		assert.equal(h.text("Docs/a.md"), note);
	}
	h.write("Docs/a.md", note.replace("Date", "connie-publish: false\nDate"));
	assert.equal((await h.publish()).published.length, 0);
});

test("the page id goes into the properties of a note with a byte order mark", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "\uFEFF---\ntags: [radar]\n---\nText", "Docs/z.md": "Z" },
		{ labelProperties: ["tags"] },
	);
	await h.publish();
	assert.equal(h.text("Docs/a.md"), '---\ntags: ["radar"]\nconnie-page-id: "1001"\n---\nText');
	await h.publish(undefined, true);
	assert.equal(h.dc.page("a").body, "<p>Text</p>");
	assert.deepEqual([...h.dc.page("a").labels], ["radar"]);
});

test("a frontmatter block without properties is not an error", async () => {
	const h = await startPlugin({ "Docs/a.md": "---\n# nothing yet\n---\nA", "Docs/b.md": "B" });
	const results = await h.publish();
	assert.equal(results.published.length, 2);
	assert.deepEqual(results.diagnostics, []);
});

test("labels people added stay, and a label the plugin no longer derives goes, even after a move", async () => {
	const h = await startPlugin({ "Docs/Drafts/n.md": { frontmatter: { tags: ["draft"] } }, "Docs/z.md": "Z" });
	await h.publish();
	h.dc.page("n").labels.add("by-hand");
	h.move("Docs/Drafts/n.md", "Docs/Final/n.md");
	h.setFrontmatter("Docs/Final/n.md", (fm) => (fm.tags = ["final"]));
	await h.publish();
	assert.deepEqual([...h.dc.page("n").labels].sort(), ["by-hand", "final"]);
	assert.ok(!h.dc.requests.some((r) => r.method === "DELETE" && r.query.get("name") === "by-hand"));
});

test("a label that a person added stays theirs when a property of the note gives it as well", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": { frontmatter: { tags: ["radar"], type: "hub" } }, "Docs/z.md": "Z" },
		{ labelProperties: ["tags"] },
	);
	const labels = () => [...h.dc.page("a").labels].sort();
	await h.publish();
	h.dc.page("a").labels.add("hub");
	await h.configure({ labelProperties: ["tags", "type"] });
	await h.publish();
	await h.publish(undefined, true);
	await h.configure({ labelProperties: [] });
	await h.publish();
	assert.deepEqual(labels(), ["hub"]);

	// Records from before September 2026 do not say which labels the plugin made.
	await h.configure({ labelProperties: ["type"] });
	const { publishedPages } = h.plugin.history;
	delete publishedPages["Docs/a.md"].labels;
	await h.publish();
	await h.configure({ labelProperties: [] });
	await h.publish();
	assert.deepEqual(labels(), []);
});

test("a page whose labels cannot be read is not written, and is tried again", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	await h.publish();
	h.dc.page("a").labels.add("by-hand");
	h.edit("Docs/a.md", "A again");
	h.dc.intercept = (r) => (r.method === "GET" && r.path.endsWith("/label") ? failure(500, "down") : undefined);
	const { failedFiles } = await h.publish();
	assert.match(failedFiles[0].reason, /Could not read the labels of its page/);
	assert.doesNotMatch(h.dc.page("a").body, /again/);

	h.dc.intercept = undefined;
	await h.publish();
	assert.match(h.dc.page("a").body, /again/);
	assert.ok(h.dc.page("a").labels.has("by-hand"));
});

test("a note outside the publish folder keeps its page when a published one has its title or its id", async () => {
	const h = await startPlugin(
		{ "Docs/X/Overview.md": "Of X", "Docs/Y/Overview.md": "Of Y", "Docs/Y/y.md": "Y" },
		{ folderToPublish: "Docs/X" },
	);
	await h.publish();
	h.write("Docs/Y/A copy.md", { frontmatter: { "connie-page-id": h.pageId("Docs/X/Overview.md") }, body: "Copy" });
	await h.configure({ folderToPublish: "Docs/Y" });

	const { failedFiles } = await h.publish();

	assert.match(h.dc.page("Overview").body, /Of X/);
	const reasons = Object.fromEntries(failedFiles.map(({ fileName, reason }) => [fileName, reason]));
	assert.deepEqual(Object.keys(reasons).sort(), ["Docs/Y/A copy.md", "Docs/Y/Overview.md"]);
	assert.match(reasons["Docs/Y/A copy.md"], /belongs to "Docs\/X\/Overview\.md"/);
	assert.match(reasons["Docs/Y/Overview.md"], /the page of "Docs\/X\/Overview\.md", which is not published now/);
	assert.match(reasons["Docs/Y/Overview.md"], /connie-publish: false/);

	h.setFrontmatter("Docs/X/Overview.md", (fm) => (fm["connie-publish"] = false));
	assert.deepEqual(failedPaths(await h.publish()), [], "as the message advises");
	assert.match(h.dc.page("Overview").body, /Of Y/);
	assert.match(h.dc.page("A copy").body, /Copy/);
});

test("a landing note that cannot be published now keeps its page, with its folder's notes below it", async () => {
	for (const why of ["unreadable", "outside the publish folder"]) {
		const h = await startPlugin({ "Docs/Sub/README.md": "Landing", "Docs/Sub/a.md": "A", "Docs/z.md": "Z" });
		await h.publish();
		if (why === "unreadable") {
			h.write("Docs/Sub/README.md", `---\ntitle: a: b\nconnie-page-id: "${h.dc.page("Sub").id}"\n---\n`);
		} else {
			await h.configure({ folderToPublish: "Other" });
			for (const path of ["Docs/Sub/a.md", "Docs/z.md"]) h.setFrontmatter(path, (fm) => (fm["connie-publish"] = true));
		}
		h.edit("Docs/Sub/a.md", "A again");

		const { failedFiles } = await h.publish();

		assert.deepEqual(failedFiles, [], why);
		assert.match(h.dc.page("Sub").body, /Landing/, why);
		assert.match(h.dc.page("a").body, /again/, why);
		assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"], why);
		assert.ok(h.plugin.history.publishedPages["Docs/Sub/README.md"], `still tracked: ${why}`);
	}
});

test("a folder with two landing notes keeps its page while the first one cannot be read", async () => {
	for (const [first, second] of [
		["index", "README"],
		["index", "readme"],
		["README", "Sub"],
	]) {
		for (const unreadable of [[first], [first, second]]) {
			const what = `${first} and ${second}, ${unreadable.length} cannot be read`;
			const landing = (name: string) => ({ frontmatter: { "connie-title": `Of ${name}` }, body: `Text of ${name}` });
			const notes = { [`Docs/Sub/${first}.md`]: landing(first), [`Docs/Sub/${second}.md`]: landing(second) };
			const h = await startPlugin({ ...notes, "Docs/Sub/a.md": "A", "Docs/z.md": "Z" });
			await h.publish();
			const { id } = h.dc.page(`Of ${first}`);
			for (const name of unreadable) {
				const pageId = h.dc.page(`Of ${name}`).id;
				h.write(`Docs/Sub/${name}.md`, `---\nconnie-page-id: "${pageId}"\ntitle: Part 2: more\n---\nX`);
			}
			const results = await h.publish(undefined, true);
			assert.deepEqual(results.failedFiles, [], what);
			assert.ok(!problemsOf(results).some((problem) => problem.startsWith("page-not-moved")), what);
			assert.equal(h.dc.page(`Of ${first}`).id, id, what);
			assert.match(h.dc.page(`Of ${first}`).body, new RegExp(`Text of ${first}`), what);
			assert.deepEqual(h.dc.breadcrumb("a"), ["Home", `Of ${first}`, "a"], what);
		}
	}
});

test("a landing note becomes a note of its folder when another one is written that cannot be read yet", async () => {
	const h = await startPlugin({ "Docs/Sub/README.md": "R", "Docs/Sub/a.md": "A", "Docs/z.md": "Z" });
	await h.publish();
	h.write("Docs/Sub/index.md", "---\ntitle: Part 2: more\n---\nIndex");
	const results = await h.publish();
	assert.deepEqual(results.failedFiles, []);
	assert.match(h.dc.page("README").body, /R/);
	for (const title of ["README", "a"]) assert.deepEqual(h.dc.breadcrumb(title), ["Home", "Sub", title]);
	const { id } = h.dc.page("Sub");
	h.write("Docs/Sub/index.md", "Index");
	assert.deepEqual((await h.publish()).failedFiles, []);
	assert.equal(h.dc.page("Sub").id, id);
	assert.match(h.dc.page("Sub").body, /Index/);
});

test("a page someone else edited last is not touched at all, and the note does not get its id", async () => {
	const h = await startPlugin(
		{ "Docs/Sub/Guide.md": "See [the script](run.py)", "Docs/Sub/run.py": "print()", "Docs/z.md": "Z" },
		{ attachLinkedFiles: true },
	);
	const people = h.dc.addPage({ title: "People" });
	const guide = h.dc.addPage({ title: "Guide", parent: people.id, body: "Theirs", lastEditor: "alice" });

	const { failedFiles } = await h.publish();

	assert.match(failedFiles[0].reason, /was last edited by "alice", so it was left as it is/);
	assert.deepEqual([guide.parent, guide.body, guide.version, guide.attachments], [people.id, "Theirs", 1, []]);
	assert.equal(h.frontmatter("Docs/Sub/Guide.md")?.["connie-page-id"], undefined);
});

test("a folder's page that someone else edited stays where they put it, when only a note below it changes", async () => {
	const h = await startPlugin({ "Docs/Sub/README.md": "Landing", "Docs/Sub/a.md": "A", "Docs/z.md": "Z" });
	await h.publish();
	const people = h.dc.addPage({ title: "People" });
	Object.assign(h.dc.page("Sub"), { parent: people.id, lastEditor: "alice" });
	h.edit("Docs/Sub/a.md", "A again");
	assert.deepEqual((await h.publish()).failedFiles, []);
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "People", "Sub", "a"]);
});

test("a page made by hand keeps its text and place when a folder has its title", async () => {
	const h = await startPlugin({ "Docs/Radar/a.md": "A", "Docs/z.md": "Z" }, {});
	const people = h.dc.addPage({ title: "People" });
	const radar = h.dc.addPage({ title: "Radar", parent: people.id, body: "<p>Written by hand</p>" });

	const { failedFiles } = await h.publish();

	assert.equal(failedFiles.length, 1);
	assert.equal(failedFiles[0].fileName, '(folder "Radar")');
	assert.match(failedFiles[0].reason, /has a text that the plugin did not write, so it was left as it is/);
	assert.deepEqual([radar.body, radar.version, radar.parent], ["<p>Written by hand</p>", 1, people.id]);
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "People", "Radar", "a"]);
	assert.equal((await h.publish()).skipped, 2, "there is nothing to try again");

	radar.body = "";
	h.edit("Docs/Radar/a.md", "A again");
	assert.deepEqual((await h.publish()).failedFiles, []);
	assert.match(radar.body, /ac:name="pagetree"/);
});

test("a folder's page that the plugin wrote itself gets its page tree, in whatever form it was", async () => {
	const macro = (rest: string) => `<p><ac:structured-macro ac:name="children" ac:schema-version="2"${rest}</p>`;
	for (const body of [
		"",
		"<p />",
		"<p>Page not published yet</p>",
		macro(' ac:macro-id="1"><ac:parameter ac:name="depth">1</ac:parameter></ac:structured-macro>'),
		macro(" />"),
	]) {
		const h = await startPlugin({ "Docs/Radar/a.md": "A", "Docs/z.md": "Z" });
		const radar = h.dc.addPage({ title: "Radar", body });
		assert.deepEqual((await h.publish()).failedFiles, [], body);
		assert.match(radar.body, /ac:name="pagetree"/, body);
	}
	const h = await startPlugin({ "Docs/Radar/a.md": "A", "Docs/z.md": "Z" });
	const mixed = `${macro(" />")}<p>By hand</p>${macro("></ac:structured-macro>")}`;
	const radar = h.dc.addPage({ title: "Radar", body: mixed });
	await h.publish();
	assert.equal(radar.body, mixed, "a list of pages with a text next to it is someone's own");
});

test("a page that a new landing note could not take over is not trashed as that of the old one", async () => {
	const h = await startPlugin(
		{ "Docs/Sub/README.md": "Landing", "Docs/Sub/a.md": "A", "Docs/z.md": "Z" },
		{ onDeletedNote: "trash" },
	);
	await h.publish();
	h.dc.page("Sub").lastEditor = "alice";
	h.remove("Docs/Sub/README.md");
	h.write("Docs/Sub/index.md", "New landing");
	const { failedFiles } = await h.publish();
	assert.match(failedFiles[0].reason, /last edited by "alice"/);
	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"]);
});

test("a folder does not take the page of another folder's landing note", async () => {
	const h = await startPlugin({ "Docs/Setup/README.md": "Setup of all", "Docs/z.md": "Z" });
	await h.publish();
	h.write("Docs/Product/Setup/x.md", "X");
	h.write("Docs/Product/y.md", "Y");
	await h.configure({ folderToPublish: "Docs/Product" });
	const { failedFiles } = await h.publish();
	assert.match(failedFiles[0].reason, /the page of "Docs\/Setup\/README\.md", which is not published now/);
	assert.match(h.dc.page("y").body, /Y/);
});

test("a folder titled by its landing note keeps its page while that note cannot be read", async () => {
	const properties = { title: "Radar Overview" };
	const h = await startPlugin(
		{ "Docs/Sub/README.md": { frontmatter: properties, body: "R" }, "Docs/Sub/a.md": "A", "Docs/z.md": "Z" },
		{ titleSource: "frontmatter", onDeletedNote: "trash" },
	);
	await h.publish();
	const titles = h.dc.titles();
	const { id } = h.dc.page("Radar Overview");
	h.write("Docs/Sub/README.md", `---\ntitle: Radar: Overview\nconnie-page-id: "${id}"\n---\nR`);
	assert.deepEqual((await h.publish()).failedFiles, []);
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Radar Overview", "a"]);
	h.write("Docs/Sub/README.md", { frontmatter: { ...properties, "connie-page-id": id }, body: "R" });
	await h.publish();
	assert.deepEqual([h.dc.titles(), h.dc.trashedTitles()], [titles, []]);
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Radar Overview", "a"]);
});

test("a new address of the same Confluence does not strand a pinned page", async () => {
	const h = await startPlugin({ "Docs/pinned.md": "P", "Docs/a.md": "A" });
	await h.publish();
	h.setFrontmatter("Docs/pinned.md", (fm) => (fm["connie-dont-change-parent-page"] = true));
	h.dc.page("pinned").parent = null;
	const titles = h.dc.titles();
	await h.configure({ confluenceBaseUrl: "https://wiki.example.test" });
	assert.deepEqual((await h.publish()).failedFiles, []);
	assert.deepEqual([h.dc.titles(), h.dc.breadcrumb("pinned")], [titles, ["pinned"]]);
	assert.equal((await h.publish()).skipped, 2);
});

test("a copy that gives the page back gets one of its own", async () => {
	const h = await startPlugin({ "Docs/plan.md": "The original", "Docs/z.md": "Z" });
	await h.publish();
	const frontmatter = h.frontmatter("Docs/plan.md");
	h.move("Docs/plan.md", "Docs/plan-2025.md");
	h.write("Docs/plan-2024.md", { frontmatter, body: "The copy" });
	const { failedFiles } = await h.publish();
	assert.match(failedFiles[0].reason, /remove connie-page-id from it/);

	h.setFrontmatter("Docs/plan-2024.md", (fm) => delete fm["connie-page-id"]);
	assert.deepEqual((await h.publish()).failedFiles, []);
	assert.match(h.dc.page("plan-2024").body, /The copy/);
	assert.match(h.dc.page("plan-2025").body, /The original/);
	assert.equal((await h.publish()).skipped, 3);
});

test("a blog post from an earlier version is left alone, also when its note becomes a page or is deleted", async () => {
	const h = await startPlugin({ "Docs/news.md": "January", "Docs/z.md": "Z" }, { onDeletedNote: "trash" });
	await h.publish();
	const post = h.dc.page("news");
	const { body } = post;
	Object.assign(post, { type: "blogpost", parent: null });
	h.setFrontmatter("Docs/news.md", (fm) => (fm["connie-content-type"] = "blogpost"));
	const isUntouched = () => assert.deepEqual([post.trashed, post.version, post.body], [false, 2, body]);

	const refused = await h.publish();
	assert.deepEqual(
		refused.diagnostics.map(({ kind, sourcePath, subject }) => [kind, sourcePath, subject]),
		[["note-not-a-page", "Docs/news.md", "blogpost"]],
	);
	assert.deepEqual([refused.failedFiles, refused.orphansHandled], [[], null]);
	assert.match((await h.publish("Docs/news.md")).failedFiles[0].reason, /and the plugin only publishes pages/);
	isUntouched();

	h.setFrontmatter("Docs/news.md", (fm) => delete fm["connie-content-type"]);
	assert.match((await h.publish()).failedFiles[0].reason, /is a blogpost in Confluence and not a page/);
	isUntouched();

	h.setFrontmatter("Docs/news.md", (fm) => delete fm["connie-page-id"]);
	const asPage = await h.publish();
	assert.deepEqual([asPage.failedFiles, asPage.orphansHandled?.blogPosts], [[], [post.id]]);
	assert.notEqual(h.pageId("Docs/news.md"), post.id);
	isUntouched();
	const again = await h.publish();
	assert.deepEqual([again.skipped, again.orphansHandled, h.dc.trashedTitles()], [2, null, []]);
});

test("a blog post as landing note does not hold up its folder, and links to it are reported", async () => {
	const h = await startPlugin(
		{
			"Docs/G/README.md": { frontmatter: { "connie-content-type": "blogpost", "connie-page-id": "77" } },
			"Docs/G/a.md": { frontmatter: { related: ["news"] }, body: "See [the news](../news.md) and [[news]]." },
			"Docs/news.md": { frontmatter: { "connie-content-type": "blogpost" } },
			"Docs/x/news.md": "Another note of that name",
		},
		{ onDeletedNote: "trash" },
	);
	const post = h.dc.addPage({ id: "77", type: "blogpost", title: "README", body: "January", parent: null });

	const results = await h.publish();

	assert.deepEqual(results.failedFiles, []);
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "G", "a"]);
	assert.match(h.dc.page("G").body, /ac:name="pagetree"/);
	assert.deepEqual([post.body, post.version, post.trashed, h.pageId("Docs/G/README.md")], ["January", 1, false, "77"]);
	assert.ok(h.dc.titles().includes("news"), "the title is free for the note that is published");
	assert.deepEqual(problemsOf(results).sort(), [
		"ambiguous-stem-resolved: Docs/G/a.md",
		"note-not-a-page: Docs/G/README.md",
		"note-not-a-page: Docs/news.md",
		"target-not-published: Docs/G/a.md",
	]);
	assert.match((await h.dryRun()).report, /blogpost/);
});

test("the parent page has to be a page", async () => {
	const h = await startPlugin({ "Docs/README.md": "Landing", "Docs/a.md": "A" }, { publishRootLanding: true });
	const post = Object.assign(h.dc.page("Home"), { type: "blogpost", body: "January" });
	await assert.rejects(h.publish(), /Could not read the parent page \(100\)\. It is a blogpost and not a page/);
	assert.equal(post.body, "January");
});

test("a date for a blog post does not make one, and a wrong date does not stop the note", async () => {
	const h = await startPlugin({
		"Docs/a.md": { frontmatter: { "connie-blog-post-date": "2026-03-31" } },
		"Docs/b.md": { frontmatter: { "connie-blog-post-date": "soon", "connie-content-type": "page" } },
	});
	assert.deepEqual((await h.publish()).failedFiles, []);
	assert.deepEqual([h.dc.page("a").type, h.dc.page("b").type], ["page", "page"]);
});

test("page ids from another server are not used, for a moved note or without publish records", async () => {
	for (const change of ["moved", "records reset"]) {
		const h = await startPlugin({ "Docs/a.md": "A", "Docs/z.md": "Z" });
		await h.publish();
		const id = h.pageId("Docs/a.md");
		if (change === "moved") h.move("Docs/a.md", "Docs/b.md");
		else h.plugin.history.publishedPages = {};
		const production = new MockDataCenter();
		const theirs = production.addPage({ id, title: "Runbook", body: "Theirs", parent: null });
		setTransport(production.transport);
		await h.configure({ confluenceBaseUrl: "https://production.example.test" });

		const { failedFiles } = await h.publish();

		assert.deepEqual([theirs.title, theirs.body, theirs.parent], ["Runbook", "Theirs", null], change);
		if (change === "moved") assert.match(production.page("b").body, /A/);
		else assert.match(failedFiles[0].reason, /If the number is from another Confluence, remove connie-page-id/);
	}
});

test("a landing note that was published at another address is written along with a note of its folder", async () => {
	const h = await startPlugin({ "Docs/Sub/README.md": "Old", "Docs/Sub/a.md": "A", "Docs/z.md": "Z" });
	await h.publish();
	h.edit("Docs/Sub/README.md", "New");
	await h.configure({ confluenceBaseUrl: "https://wiki.example.test" });
	await h.publish("Docs/Sub/a.md");
	assert.match(h.dc.page("Sub").body, /New/);
});

test("notes that fail on one server are still up to date on another", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/z.md": "Z" });
	await h.publish();
	const full = new MockDataCenter();
	full.intercept = ({ method }) => (method === "POST" ? failure(507, "The disk is full") : undefined);
	setTransport(full.transport);
	const { confluenceBaseUrl } = h.plugin.settings;
	await h.configure({ confluenceBaseUrl: "https://full.example.test" });
	assert.equal((await h.publish()).failedFiles.length, 2);

	setTransport(h.dc.transport);
	await h.configure({ confluenceBaseUrl });
	assert.equal((await h.publish()).skipped, 2);
});

test("the page of a note is left alone when it is made the parent page", async () => {
	const h = await startPlugin({ "Docs/Sub/README.md": "Landing", "Docs/Sub/Deep/a.md": "A", "Docs/z.md": "Z" });
	await h.publish();
	for (const [title, folderToPublish] of [
		["Sub", "Docs/Sub"],
		["Deep", "Docs"],
	]) {
		await h.configure({ confluenceParentId: h.dc.page(title).id, folderToPublish });
		const { failedFiles } = await h.publish();
		assert.match(failedFiles[0].reason, /is the parent page or a page above it/, title);
		assert.deepEqual(h.dc.breadcrumb("Sub"), ["Home", "Sub"], title);
	}
});

test("notes and folders whose titles differ only in case get different titles", async () => {
	const h = await startPlugin({ "Docs/Radar/part.md": "Part", "Docs/radar.md": "The note", "Docs/x/PART.md": "Other" });
	assert.deepEqual((await h.publish()).failedFiles, []);
	assert.match(h.dc.page("radar").body, /The note/);
	assert.equal(new Set(h.dc.titles().map((title) => title.toLowerCase())).size, 6);
});

test("a note whose page cannot be looked up does not get a second page", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	await h.publish();
	const id = h.pageId("Docs/b.md");
	h.setFrontmatter("Docs/b.md", (fm) => (fm["connie-title"] = "Better"));
	h.dc.intercept = (r) => (r.method === "GET" && r.path === `/api/content/${id}` ? failure(500, "down") : undefined);
	const { failedFiles } = await h.publish();
	assert.match(failedFiles[0].reason, /Could not look up its page in Confluence\. HTTP 500/);
	assert.deepEqual(h.dc.titles(), ["Home", "a", "b"]);
	assert.equal(h.pageId("Docs/b.md"), id);
});

test("a linked file that has not changed is not sent again", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "[script](run.py)", "Docs/run.py": "print(1)", "Docs/b.md": "B" },
		{ attachLinkedFiles: true },
	);
	const uploads = () => h.dc.requests.filter((r) => r.method !== "GET" && r.path.includes("/child/attachment")).length;
	await h.publish();
	assert.equal(uploads(), 1);
	h.edit("Docs/a.md", "Again: [script](run.py)");
	await h.publish();
	assert.equal(uploads(), 0);
	h.write("Docs/run.py", "print(2)");
	await h.publish(undefined, true);
	assert.ok(uploads() > 0);
});

test("a label that someone adds while the page is written stays", async () => {
	const h = await startPlugin({ "Docs/a.md": { frontmatter: { tags: ["radar"] }, body: "A" } });
	const labelReads = () =>
		h.dc.requests.filter(({ method, path }) => method === "GET" && path.endsWith("/label")).length;
	h.whenWriting("a", () => h.dc.page("a").labels.add("by-hand"));
	await h.publish();
	assert.deepEqual([...h.dc.page("a").labels].sort(), ["by-hand", "radar"]);
	assert.equal(labelReads(), 1);
});

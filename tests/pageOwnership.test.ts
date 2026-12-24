import { test } from "node:test";
import assert from "node:assert/strict";

import { failure, MockDataCenter, publishedPaths, startPlugin } from "./support/pluginHarness";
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
	assert.deepEqual(
		results.failedFiles.map(({ fileName }) => fileName),
		["Docs/Note 1.md"],
	);
	assert.match(results.failedFiles[0].reason, /belongs to "Docs\/Note\.md"/);
	assert.match(h.dc.page("Note").body, /Original/);

	h.setFrontmatter("Docs/Note 1.md", (fm) => delete fm["connie-page-id"]);
	await h.publish();
	assert.match(h.dc.page("Note 1").body, /Copy/);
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

test("of two notes with one title, the second never overwrites the first, in any batch", async () => {
	for (const batchSize of [1, 20]) {
		const h = await startPlugin(
			{ "Docs/x/Same.md": "First", "Docs/y/Same.md": "Second", "Docs/z.md": "Z" },
			{ deduplicateTitles: false, batchSize },
		);
		const results = await h.publish();
		assert.deepEqual(
			results.failedFiles.map(({ fileName }) => fileName),
			["Docs/y/Same.md"],
		);
		assert.match(h.dc.page("Same").body, /First/);
	}
});

test("a page deleted in Confluence is made again, without failing the rest of the batch", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/c.md": "C" });
	await h.publish();
	h.dc.page("b").trashed = true;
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
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/c.md": "C" }, { onDeletedNote: "trash" });
	await h.publish();
	h.write("Docs/b.md", "---\ntitle: Radar: an overview\nconnie-publish: false\n---\nPrivate");
	h.edit("Docs/a.md", "A again");

	const results = await h.publish();

	assert.deepEqual(publishedPaths(results), ["Docs/a.md"]);
	assert.deepEqual(results.failedFiles, []);
	assert.deepEqual(
		results.diagnostics?.map(({ kind, sourcePath }) => [kind, sourcePath]),
		[["properties-unreadable", "Docs/b.md"]],
	);
	assert.doesNotMatch(h.dc.page("b").body, /Private/, "its page is left as it was");
});

test("a frontmatter block without properties is not an error", async () => {
	const h = await startPlugin({ "Docs/a.md": "---\n# nothing yet\n---\nA", "Docs/b.md": "B" });
	const results = await h.publish();
	assert.equal(results.filesUploadResult.length, 2);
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

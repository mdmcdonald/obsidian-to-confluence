/**
 * What "trash" mode may and may not remove from Confluence, driven through the
 * real publish. A page that belongs to a live note, a live folder or the
 * configured parent must never be trashed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { failedPaths, failure, PARENT_ID, publishedPaths, startPlugin, type Harness } from "./support/pluginHarness";

const TRASH = { onDeletedNote: "trash" } as const;

test("a deleted note's page is trashed and forgotten", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, TRASH);
	await h.publish();
	const id = h.pageId("Docs/b.md");
	h.remove("Docs/b.md");

	const results = await h.publish();

	assert.deepEqual(h.dc.trashedTitles(), ["b"]);
	assert.deepEqual(results.orphansHandled?.removed, [id]);
	assert.deepEqual(Object.keys(h.plugin.history.publishedPages), ["Docs/a.md"]);
});

test("folder pages with no landing note survive every publish", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/Sub/b.md": "B", "Docs/Sub/Deep/c.md": "C" }, TRASH);

	for (let run = 1; run <= 3; run++) {
		const results = await h.publish();
		assert.deepEqual(h.dc.trashedTitles(), [], `run ${run}`);
		assert.equal(results.orphansHandled ?? null, null, `run ${run}`);
	}
	assert.deepEqual(h.dc.breadcrumb("c"), ["Home", "Sub", "Deep", "c"]);
});

test("folder pages recorded by an earlier version are dropped on load, not trashed", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/Sub/b.md": "B" }, TRASH);
	await h.publish();
	const folder = h.dc.page("Sub");
	const stale = { pageId: folder.id, hash: "" };
	const { publishedPages, ...stored } = h.stored;
	await h.boot({ ...stored, publishedPages: { ...publishedPages, "__folder__/Sub": stale, "Docs/Sub": stale } });

	await h.publish();

	assert.equal(folder.trashed, false);
	assert.deepEqual(Object.keys(h.plugin.history.publishedPages).sort(), ["Docs/Sub/b.md", "Docs/a.md"]);
});

test("publishing one child does not make its folder's landing note look changed", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/Sub/README.md": "Landing", "Docs/Sub/b.md": "B" });
	await h.publish();
	await h.publish();
	const before = h.plugin.history.publishedPages["Docs/Sub/README.md"];

	await h.publish("Docs/Sub/b.md");

	assert.ok(before.hash);
	assert.deepEqual(h.plugin.history.publishedPages["Docs/Sub/README.md"], before);
});

const ROOT_LANDING_CHANGES: Record<string, (h: Harness) => unknown> = {
	"is deleted": (h) => h.remove("Docs/README.md"),
	"is renamed": (h) => h.move("Docs/README.md", "Docs/intro.md"),
	"opts out of publishing": (h) => h.setFrontmatter("Docs/README.md", (fm) => (fm["connie-publish"] = false)),
	"stops being promoted": (h) => h.configure({ publishRootLanding: false }),
	"is deleted after the parent page setting changed": async (h) => {
		h.dc.addPage({ id: "200", title: "Other home" });
		await h.configure({ confluenceParentId: "200" });
		h.remove("Docs/README.md");
	},
};
for (const [change, apply] of Object.entries(ROOT_LANDING_CHANGES)) {
	test(`the parent page survives when the root landing note ${change}`, async () => {
		const h = await startPlugin(
			{ "Docs/README.md": "Welcome", "Docs/a.md": "A", "Docs/b.md": "B" },
			{ ...TRASH, publishRootLanding: true },
		);
		await h.publish();
		assert.match(h.dc.page("Home").body, /Welcome/, "the landing note was promoted");
		await apply(h);

		await h.publish();
		await h.publish();

		assert.equal(h.dc.pages.get(PARENT_ID)?.trashed, false);
		assert.deepEqual(h.dc.trashedTitles(), []);
	});
}

test("a folder page survives losing its landing note", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/Sub/README.md": "Old landing text", "Docs/Sub/b.md": "B" },
		TRASH,
	);
	await h.publish();
	await h.publish();
	h.remove("Docs/Sub/README.md");

	await h.publish();
	await h.publish();

	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.deepEqual(h.dc.breadcrumb("b"), ["Home", "Sub", "b"]);
	assert.doesNotMatch(h.dc.page("Sub").body, /Old landing text/);
	assert.equal(h.plugin.history.publishedPages["Docs/Sub/README.md"], undefined);
});

test("notes move with their folder page when it loses the landing note that titled it", async () => {
	const h = await startPlugin(
		{
			"Docs/a.md": "A",
			"Docs/Sub/README.md": { frontmatter: { title: "Radar Overview" } },
			"Docs/Sub/m.md": "M",
			"Docs/Sub/n.md": "N",
		},
		{ ...TRASH, titleSource: "frontmatter" },
	);
	await h.publish();
	assert.deepEqual(h.dc.breadcrumb("m"), ["Home", "Radar Overview", "m"]);
	h.remove("Docs/Sub/README.md");
	h.edit("Docs/Sub/n.md", "N, edited");

	await h.publish();
	await h.publish();

	for (const note of ["m", "n"]) assert.deepEqual(h.dc.breadcrumb(note), ["Home", "Sub", note]);
	assert.deepEqual(h.dc.trashedTitles(), ["Radar Overview"]);
});

test("a folder page whose title could not be looked up is not trashed with its landing note", async () => {
	const h = await startPlugin({ "Docs/Sub/README.md": "Landing", "Docs/Sub/a.md": "A", "Docs/z.md": "Z" }, TRASH);
	await h.publish();
	h.remove("Docs/Sub/README.md");
	h.dc.intercept = ({ query }) => (query.get("title") === "Sub" ? failure(500, "down") : undefined);
	await h.publish();
	assert.deepEqual(h.dc.trashedTitles(), []);
});

test("a folder page is trashed with its landing note when the whole folder is deleted", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/Sub/README.md": "Landing", "Docs/Sub/b.md": "B" }, TRASH);
	await h.publish();
	h.remove("Docs/Sub/README.md");
	h.remove("Docs/Sub/b.md");
	await h.publish();
	assert.deepEqual(h.dc.trashedTitles().sort(), ["Sub", "b"]);
});

test("a moved note keeps its page when publishing it fails", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, TRASH);
	await h.publish();
	const page = h.dc.page("b");
	page.lastEditor = "someone-else"; // the library refuses to overwrite this
	h.move("Docs/b.md", "Docs/b2.md");

	const results = await h.publish();

	assert.deepEqual(failedPaths(results), ["Docs/b2.md"]);
	assert.equal(page.trashed, false);
});

test("a note that is moved before a publish, and once more while it runs, keeps its page", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/n.md": "N" }, { ...TRASH, batchSize: 1 });
	await h.publish();
	const id = h.pageId("Docs/n.md");
	h.edit("Docs/a.md", "A again");
	h.move("Docs/n.md", "Docs/Sub/n.md");
	h.whenWriting("a", () => h.move("Docs/Sub/n.md", "Docs/Other/n.md"));

	await h.publish();
	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.deepEqual((await h.publish()).failedFiles, []);
	assert.equal(h.dc.page("n").id, id);
});

test("a note with a slip in its properties keeps its page when it is moved during a publish", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/n.md": "N" }, TRASH);
	await h.publish();
	const id = h.pageId("Docs/n.md");
	h.edit("Docs/a.md", "A again");
	h.write("Docs/n.md", `---\ntitle: Part 2: more\nconnie-page-id: "${id}"\n---\nN`);
	h.whenWriting("a", () => h.move("Docs/n.md", "Docs/Sub/n.md"));

	await h.publish();
	assert.deepEqual(h.dc.trashedTitles(), []);
});

/** Ways to take a landing note back. */
const WITHDRAWALS: Record<string, (h: Harness) => unknown> = {
	deleted: (h) => h.remove("Docs/Sub/README.md"),
	"opted out": (h) => h.write("Docs/Sub/README.md", { frontmatter: { "connie-publish": false }, body: "Private" }),
};

for (const [change, withdraw] of Object.entries(WITHDRAWALS)) {
	test(`the text of a landing note that is ${change} goes, whatever happened to the publishes before`, async () => {
		for (const onDeletedNote of ["trash", "report", "off"] as const) {
			for (const trouble of ["slip", "refused page", "refused title"]) {
				const what = `${trouble}, ${onDeletedNote}`;
				const frontmatter = trouble === "refused title" ? { "connie-title": "People" } : {};
				const h = await startPlugin(
					{ "Docs/Sub/README.md": { frontmatter, body: "Private" }, "Docs/Sub/a.md": "A", "Docs/z.md": "Z" },
					{ onDeletedNote },
				);
				await h.publish();
				if (trouble === "slip") {
					h.write("Docs/Sub/README.md", "---\ntitle: Part 2: more\n---\nPrivate");
					await h.publish();
					withdraw(h);
				} else {
					withdraw(h);
					h.dc.intercept = ({ method, body }) =>
						method === "PUT" && body?.title === "Sub" ? failure(500, "Busy") : undefined;
					await h.publish();
					h.dc.intercept = undefined;
				}

				await h.publish();
				assert.doesNotMatch(h.dc.page("Sub").body, /Private/, what);
				assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"], what);
				assert.deepEqual((await h.publish()).published, [], `${what}: once is enough`);
			}
		}
	});
}

test("a landing note that was moved and cannot be published does not hold up the notes next to it", async () => {
	const landing = "---\ntitle: Overview\n---\nR";
	const h = await startPlugin({ "Docs/Sub/README.md": landing, "Docs/Sub/a.md": "A", "Docs/z.md": "Z" });
	await h.publish();
	h.dc.page("Overview").lastEditor = "someone-else";
	h.move("Docs/Sub/README.md", "Docs/overview.md");
	await h.publish();
	assert.deepEqual(h.dc.breadcrumb("a").slice(-2), ["Sub", "a"]);
	const results = await h.publish();
	assert.deepEqual([publishedPaths(results), failedPaths(results)], [[], ["Docs/overview.md"]]);
});

test("the page of a new note that is deleted while it is written goes with the next publish", async () => {
	const h = await startPlugin({ "Docs/a.md": "A" }, TRASH);
	await h.publish();
	h.write("Docs/n.md", "N");
	h.whenWriting("n", () => h.remove("Docs/n.md"));

	assert.deepEqual(failedPaths(await h.publish()), ["Docs/n.md"]);
	await h.publish();
	assert.deepEqual(h.dc.titles(), ["Home", "a"]);
});

test("the page made for a landing note that is deleted before its turn goes with the next publish", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/z.md": "Z" }, { ...TRASH, batchSize: 1 });
	await h.publish();
	h.edit("Docs/a.md", "A again");
	h.write("Docs/Sub/b.md", "B");
	h.write("Docs/Sub/index.md", { frontmatter: { "connie-title": "People" } });
	h.whenWriting("a", () => h.remove("Docs/Sub/index.md"));

	assert.deepEqual(failedPaths(await h.publish()), ["Docs/Sub/index.md"]);
	await h.publish();
	assert.deepEqual(h.dc.titles(), ["Home", "Sub", "a", "b", "z"]);
	assert.deepEqual(h.dc.breadcrumb("b"), ["Home", "Sub", "b"]);
});

test("a label goes with its tag although the note was moved while it was written", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/n.md": "N" });
	await h.publish();
	const page = h.dc.page("n");
	h.setFrontmatter("Docs/n.md", (fm) => (fm.tags = ["radar"]));
	h.whenWriting("n", () => h.move("Docs/n.md", "Docs/m.md"));
	await h.publish();
	assert.deepEqual([...page.labels], ["radar"]);

	h.setFrontmatter("Docs/m.md", (fm) => delete fm.tags);
	await h.publish();
	assert.deepEqual([...page.labels], []);
});

test("a parent page or someone else's page is not trashed with a note that is deleted while it is published", async () => {
	const notes = { "Docs/README.md": "Top", "Docs/a.md": "A", "Docs/guide.md": "G" };
	const h = await startPlugin(notes, { ...TRASH, publishRootLanding: true });
	h.dc.addPage({ id: "200", title: "Other home" });
	const { id } = h.dc.addPage({ title: "guide", lastEditor: "someone", body: "<p>Theirs</p>" });
	h.whenWriting("Home", () => ["Docs/README.md", "Docs/guide.md"].forEach((path) => h.remove(path)));
	await h.publish();

	await h.configure({ confluenceParentId: "200" });
	await h.publish();
	await h.publish();
	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.equal(h.dc.page("guide").id, id);
});

test("a page someone already removed in Confluence is forgotten, not reported as a failure", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, TRASH);
	await h.publish();
	const id = h.pageId("Docs/b.md");
	h.dc.trash(h.dc.page("b"));
	h.remove("Docs/b.md");

	const first = await h.publish();
	const second = await h.publish();

	assert.deepEqual(first.orphansHandled?.alreadyGone, [id]);
	assert.deepEqual(first.orphansHandled?.failed, []);
	assert.equal(second.orphansHandled ?? null, null);
});

test("a page that cannot be looked up is not taken for one that is gone", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, TRASH);
	await h.publish();
	const id = h.pageId("Docs/b.md");
	h.remove("Docs/b.md");
	h.dc.intercept = ({ path }) => (path === `/api/content/${id}` ? failure(500, "down") : undefined);
	assert.deepEqual((await h.publish()).orphansHandled?.failed, [id]);

	h.dc.intercept = undefined;
	assert.deepEqual((await h.publish()).orphansHandled?.removed, [id], "the next publish retries");
});

test("nothing happens to the pages of deleted notes by default, nor when they are to be trashed later", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	await h.publish();
	h.remove("Docs/b.md");
	assert.equal((await h.publish()).orphansHandled, null);
	await h.configure(TRASH);
	await h.publish();
	assert.deepEqual(h.dc.trashedTitles(), []);
});

test("a 404 that did not come from Confluence does not make the plugin forget a page", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, TRASH);
	await h.publish();
	const id = h.pageId("Docs/b.md");
	h.remove("Docs/b.md");
	h.dc.intercept = (r) => (r.method === "DELETE" ? { status: 404, text: "<html>Not found</html>" } : undefined);

	const results = await h.publish();
	assert.deepEqual(results.orphansHandled?.failed, [id]);

	h.dc.intercept = undefined;
	assert.deepEqual((await h.publish()).orphansHandled?.removed, [id], "the next publish retries");
});

test("report mode stops reporting a page once it is gone from Confluence", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { onDeletedNote: "report" });
	await h.publish();
	const id = h.pageId("Docs/b.md");
	h.remove("Docs/b.md");

	assert.deepEqual((await h.publish()).orphansHandled?.ids, [id]);
	assert.deepEqual((await h.publish()).orphansHandled?.ids, [id], "still there, so still reported");
	assert.deepEqual(h.dc.trashedTitles(), []);

	h.dc.trash(h.dc.page("b"));
	assert.deepEqual((await h.publish()).orphansHandled?.alreadyGone, [id]);
	assert.equal((await h.publish()).orphansHandled ?? null, null);
});

test("a removal over the safety limit is blocked, and is not called a failure", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/c.md": "C" },
		{ ...TRASH, maxDeletePerPublish: 1 },
	);
	await h.publish();
	h.remove("Docs/b.md");
	h.remove("Docs/c.md");

	const results = await h.publish();

	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.equal(results.orphansHandled?.blockedByLimit, 1);
	assert.deepEqual(results.orphansHandled?.failed, []);
	assert.equal(results.orphansHandled?.ids.length, 2);

	await h.configure({ maxDeletePerPublish: 2 });
	await h.publish();
	assert.deepEqual(h.dc.trashedTitles().sort(), ["b", "c"]);
});

test("a page that is gone already does not count against the limit", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/c.md": "C" },
		{ ...TRASH, maxDeletePerPublish: 1 },
	);
	await h.publish();
	const pages = ["b", "c"].map((title) => h.dc.page(title));
	h.dc.trash(pages[0]);
	for (const path of ["Docs/b.md", "Docs/c.md"]) h.remove(path);

	const { orphansHandled } = await h.publish();

	assert.partialDeepStrictEqual(orphansHandled, { alreadyGone: [pages[0].id], removed: [pages[1].id] });
});

test("a limit of 0 is none", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { ...TRASH, maxDeletePerPublish: 0 });
	await h.publish();
	h.remove("Docs/b.md");
	await h.publish();
	assert.deepEqual(h.dc.trashedTitles(), ["b"]);
});

test("nothing is trashed when the publish folder matches no notes", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, TRASH);
	await h.publish();
	for (const path of ["Docs/a.md", "Docs/b.md"]) h.setFrontmatter(path, (fm) => delete fm["connie-publish"]);
	await h.configure({ folderToPublish: "Dosc" });

	const results = await h.publish();

	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.match(results.warning ?? "", /wrong "Folder to publish"/);
});

test("the publish set follows the exclusion list as it is now, not as it was last run", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/d.md": "D", "exclude.txt": "" },
		{ ...TRASH, excludeListFile: "exclude.txt" },
	);
	await h.publish();
	h.setFrontmatter("Docs/d.md", (fm) => delete fm["connie-publish"]);
	h.write("exclude.txt", "d.md");
	await h.dryRun();
	h.write("exclude.txt", "");

	await h.publish();

	assert.deepEqual(h.dc.trashedTitles(), []);
});

test("a title is refused only while the note that owns the page still exists", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/One/Guide.md": "First" });
	await h.publish();
	const id = h.pageId("Docs/One/Guide.md");
	// The note was replaced by a new file, so no connie-page-id came with it.
	h.remove("Docs/One/Guide.md");
	h.write("Docs/Two/Guide.md", "Second");

	const results = await h.publish();

	assert.deepEqual(results.failedFiles, []);
	assert.ok(publishedPaths(results).includes("Docs/Two/Guide.md"));
	assert.equal(h.pageId("Docs/Two/Guide.md"), id);
});

test("a failed trash is reported and retried", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, TRASH);
	await h.publish();
	const id = h.pageId("Docs/b.md");
	h.remove("Docs/b.md");
	h.dc.intercept = (r) => (r.method === "DELETE" ? failure(403, "No permission") : undefined);
	assert.deepEqual((await h.publish()).orphansHandled?.failed, [id]);
	h.dc.intercept = undefined;
	assert.deepEqual((await h.publish()).orphansHandled?.removed, [id]);
});

for (const [change, apply] of Object.entries<(h: Harness) => unknown>({
	"in the same publish": () => undefined,
	"when one note is published": (h) => h.publish("Docs/Radar/part.md"),
	"while pages are only reported": async (h) => {
		await h.configure({ onDeletedNote: "report" });
		await h.publish();
		await h.configure(TRASH);
	},
	"though someone else edited it": (h) => (h.dc.page("Radar").lastEditor = "alice"),
})) {
	test(`the page of a deleted note that becomes a folder's page is kept, ${change}`, async () => {
		const h = await startPlugin({ "Docs/Radar.md": "Overview", "Docs/z.md": "Z" }, TRASH);
		await h.publish();
		h.remove("Docs/Radar.md");
		h.write("Docs/Radar/part.md", "Part");
		await apply(h);

		await h.publish();
		const { orphansHandled } = await h.publish();

		assert.deepEqual(h.dc.trashedTitles(), []);
		assert.equal(orphansHandled, null);
		assert.deepEqual(h.dc.breadcrumb("part"), ["Home", "Radar", "part"]);
	});
}

test("a moved note keeps its page while Obsidian cannot give its properties", async () => {
	for (const state of ["not indexed", "not valid"]) {
		const h = await startPlugin({ "Docs/a.md": "A", "Docs/z.md": "Z" }, TRASH);
		await h.publish();
		const id = h.pageId("Docs/a.md");
		if (state === "not indexed") {
			h.move("Docs/a.md", "Docs/b.md");
			h.unindexed.add("Docs/b.md");
		} else {
			h.remove("Docs/a.md");
			h.write("Docs/b.md", `---\ntitle: a: b\nconnie-page-id: "${id}"\n---\nA`);
		}
		await h.publish();
		assert.deepEqual(h.dc.trashedTitles(), [], state);

		h.unindexed.clear();
		h.write("Docs/b.md", { frontmatter: { "connie-page-id": id }, body: "A" });
		await h.publish();
		assert.equal(h.dc.page("b").id, id, state);
	}
});

test("the page of a note that was replaced by a new one with another title is trashed", async () => {
	const h = await startPlugin(
		{ "Docs/plan.md": { frontmatter: { title: "Plan 2025" } }, "Docs/z.md": "Z" },
		{ ...TRASH, titleSource: "frontmatter" },
	);
	await h.publish();
	const old = h.pageId("Docs/plan.md");
	h.remove("Docs/plan.md");
	h.write("Docs/plan.md", { frontmatter: { title: "Plan 2026" }, body: "New" });
	const { orphansHandled } = await h.publish();
	assert.deepEqual(orphansHandled?.removed, [old]);
	assert.deepEqual(h.dc.titles(), ["Home", "Plan 2026", "z"]);
	assert.deepEqual(Object.keys(h.plugin.history.publishedPages).sort(), ["Docs/plan.md", "Docs/z.md"]);
});

test("when another note is given the name of a deleted one, the old page goes and the new one stays", async () => {
	for (const { old, next, title, isTitleFree } of [
		{ old: {}, next: {}, title: "guide", isTitleFree: false },
		{ old: { "connie-title": "2025" }, next: { "connie-title": "2026" }, title: "2026", isTitleFree: true },
	]) {
		const h = await startPlugin(
			{
				"Docs/guide.md": { frontmatter: old, body: "Old" },
				"Docs/guide-v2.md": { frontmatter: next, body: "New" },
			},
			TRASH,
		);
		await h.publish();
		const [oldId, newId] = [h.pageId("Docs/guide.md"), h.pageId("Docs/guide-v2.md")];
		h.remove("Docs/guide.md");
		h.move("Docs/guide-v2.md", "Docs/guide.md");

		// Only a full publish removes the old page, so until then it keeps its title.
		const reasons = (await h.publish("Docs/guide.md")).failedFiles.map(({ reason }) => reason).join();
		assert.match(reasons, isTitleFree ? /^$/ : new RegExp(`already used by Confluence page ${oldId}`), title);
		assert.deepEqual((await h.publish()).orphansHandled?.removed, [oldId], title);

		assert.deepEqual((await h.publish()).failedFiles, [], title);
		assert.equal(h.dc.page(title).id, newId);
		assert.deepEqual(Object.keys(h.plugin.history.publishedPages), ["Docs/guide.md"], title);
	}
});

test("a record whose page id is not a number trashes nothing, and is reported", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, TRASH);
	await h.publish();
	const id = `${h.pageId("Docs/b.md")}?x=1`;
	h.plugin.history.publishedPages["Docs/b.md"].pageId = id;
	h.remove("Docs/b.md");
	assert.deepEqual((await h.publish()).orphansHandled?.failed, [id]);
	assert.deepEqual(h.dc.trashedTitles(), []);
});

import { test } from "node:test";
import assert from "node:assert/strict";

import type { MockRequest } from "./support/mockDataCenter";
import { failedPaths, failure, problemsOf, publishedPaths, shown, startPlugin } from "./support/pluginHarness";
import { quietly } from "./support/quietly";

// The landing note comes last, so earlier batches need its page before its own batch.
const FOLDER = { "Docs/Sub/a.md": "A", "Docs/Sub/b.md": "B", "Docs/x/c.md": "C", "Docs/Sub/index.md": "Landing" };

/** Titles from file names, so a note is only read for its text. One that cannot be read then fails as late as that. */
const READ_LATE = { titleSource: "filename" } as const;

test("each page is written once, however many batches need its folder", async () => {
	const notes = { ...FOLDER, "Docs/x/d.md": "D" };
	const h = await startPlugin(notes, { batchSize: 1 });
	const results = await h.publish();
	assert.deepEqual(results.failedFiles, []);
	assert.deepEqual(publishedPaths(results), Object.keys(notes));
	for (const title of ["Sub", "x", "a"]) assert.equal(h.dc.bodyWrites(h.dc.page(title).id), 1, title);
});

test("what is published is recorded after each batch, in case Obsidian is closed before the last one", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { batchSize: 1 });
	let recorded: string[] = [];
	h.whenWriting("b", () => (recorded = Object.keys(h.stored.publishedPages)));
	await h.publish();
	assert.deepEqual(recorded, ["Docs/a.md"]);
});

test("the results name the pages whose labels changed", async () => {
	const h = await startPlugin({ "Docs/a.md": { frontmatter: { tags: ["radar"] } }, "Docs/b.md": "B" });
	const { published } = await h.publish();
	assert.deepEqual(
		published.map(({ path, labelsChanged }) => [path, labelsChanged]),
		[
			["Docs/a.md", true],
			["Docs/b.md", false],
		],
	);
});

test("publishing one note leaves its folder's landing page alone", async () => {
	const h = await startPlugin(FOLDER);
	await h.publish();
	h.edit("Docs/Sub/a.md", "A again");
	h.edit("Docs/Sub/index.md", "Landing again");
	assert.deepEqual(publishedPaths(await h.publish("Docs/Sub/a.md")), ["Docs/Sub/a.md"]);
	assert.doesNotMatch(h.dc.page("Sub").body, /again/);
	assert.deepEqual(publishedPaths(await h.publish()), ["Docs/Sub/index.md"]);
});

test("publishing one note first also writes the landing page of its folder", async () => {
	const h = await startPlugin(FOLDER);
	await h.publish("Docs/Sub/a.md");
	assert.match(h.dc.page("Sub").body, /Landing/);
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"]);
});

test("publishing one note also completes the landing page of its folder", async () => {
	const h = await startPlugin(
		{ "Docs/Sub/README.md": "[script](run.py)", "Docs/Sub/run.py": "1", "Docs/Sub/a.md": "A", "Docs/z.md": "Z" },
		{ attachLinkedFiles: true },
	);
	h.dc.intercept = ({ method, path }) =>
		method === "POST" && path.endsWith("/child/attachment") ? failure(413, "too large") : undefined;
	await h.publish();
	assert.equal(h.dc.page("Sub").attachments.length, 0);
	h.dc.intercept = undefined;
	await h.publish("Docs/Sub/a.md");
	assert.equal(h.dc.page("Sub").attachments.length, 1);
});

test("a move that Confluence rejects is reported and tried again", async () => {
	const h = await startPlugin(FOLDER);
	h.dc.intercept = (r) => (r.path.includes("/move/") ? failure(403, "Not permitted") : undefined);
	const results = await h.publish();
	assert.deepEqual(results.failedFiles, []);
	assert.ok(problemsOf(results).includes("page-not-moved: Docs/Sub/a.md"));

	h.dc.intercept = undefined;
	await h.publish();
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"]);
});

test("a Confluence that ignores moves is reported once, and unchanged notes are still skipped", async () => {
	const h = await startPlugin(FOLDER);
	h.dc.intercept = (r) => (r.path.includes("/move/") ? { status: 200, json: {} } : undefined);
	assert.deepEqual(problemsOf(await h.publish()), ["page-not-moved: (folder structure)"]);
	assert.equal((await h.publish()).skipped, 4);
});

test("whether moves are carried out is looked at once in a batch", async () => {
	const h = await startPlugin(FOLDER);
	await h.publish();
	const requests = h.dc.requests.map(({ method, path, query }) => `${method} ${path}?${query}`);
	assert.equal(requests.filter((request) => /^PUT .*\/move\/append\//.test(request)).length, 3);
	assert.equal(requests.filter((request) => /^GET .*expand=ancestors$/.test(request)).length, 1);
});

test("a folder page that cannot be written is reported by the name of its folder", async () => {
	const h = await startPlugin(FOLDER);
	h.dc.intercept = (r) => (r.method === "PUT" && r.body?.title === "x" ? failure(500, "No") : undefined);
	const { failedFiles } = await h.publish();
	assert.deepEqual(failedFiles, [{ fileName: '(folder "x")', reason: "HTTP 500: No" }]);
	assert.ok(Object.keys(h.plugin.history.publishedPages).every((path) => path.startsWith("Docs/")));
});

test("an update leaves the parent of a page to the move that follows", async () => {
	const h = await startPlugin({ "Docs/Sub/a.md": "A", "Docs/b.md": "B" });
	await h.publish();
	h.dc.page("a").parent = h.dc.page("b").id;
	h.edit("Docs/Sub/a.md", "A again");
	await h.publish();
	const update = h.dc.requests.find(({ method, body }) => method === "PUT" && body?.title === "a");
	assert.equal(update?.body.ancestors, undefined);
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"]);
});

test("a page the author pinned is not moved back", async () => {
	const h = await startPlugin({
		"Docs/Sub/a.md": { frontmatter: { "connie-dont-change-parent-page": true } },
		"Docs/b.md": "B",
	});
	await h.publish();
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"]);
	h.dc.page("a").parent = h.dc.page("b").id;
	h.edit("Docs/Sub/a.md", "A again");
	await h.publish();
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "b", "a"]);
});

test("a file that could not be attached is reported and tried again", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "[script](run.py)", "Docs/run.py": "print(1)", "Docs/b.md": "B" },
		{ attachLinkedFiles: true },
	);
	h.dc.intercept = (r) =>
		r.method !== "GET" && r.path.endsWith("/child/attachment") ? failure(413, "Too large") : undefined;
	const results = await h.publish();
	assert.deepEqual(problemsOf(results), ["attachment-failed: Docs/a.md"]);

	h.dc.intercept = undefined;
	assert.deepEqual(publishedPaths(await h.publish()), ["Docs/a.md"]);
	assert.deepEqual(
		h.dc.page("a").attachments.map(({ title }) => title),
		["run.py"],
	);
});

test("a note that cannot be converted does not hold up the others", async () => {
	for (const batchSize of [1, 20]) {
		const h = await startPlugin(
			{
				"Docs/Sub/a.md": "A",
				"Docs/Sub/README.md": "R",
				"Docs/Sub/z.md": "Z",
				"Docs/b.md": "B",
				"Docs/c.md": "C",
			},
			{ batchSize, ...READ_LATE },
		);
		for (const path of ["Docs/Sub/README.md", "Docs/b.md"]) h.unreadable.add(path);
		const results = await h.publish();
		assert.deepEqual(publishedPaths(results).sort(), ["Docs/Sub/a.md", "Docs/Sub/z.md", "Docs/c.md"]);
		assert.deepEqual(failedPaths(results).sort(), ["Docs/Sub/README.md", "Docs/b.md"]);
		for (const { reason } of results.failedFiles) assert.match(reason, /^Could not be converted\. EACCES/);

		h.unreadable.delete("Docs/Sub/README.md");
		h.edit("Docs/Sub/README.md", "Text", {});
		assert.deepEqual(publishedPaths(await h.publish()), ["Docs/Sub/README.md"]);
		assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"]);
	}
});

test("a note deleted during a publish is reported as that", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { batchSize: 1 });
	h.whenWriting("a", () => h.remove("Docs/b.md"));
	const { failedFiles } = await h.publish();
	assert.match(failedFiles[0].reason, /moved or deleted during the publish/);
});

test("a note that its author withdraws during a publish is not published, also with a slip in its properties", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/n.md": "N" }, { batchSize: 1 });
	h.whenWriting("a", () => h.write("Docs/n.md", "---\nconnie-publish: false\ntitle: Part 2: more\n---\nPrivate"));
	const results = await h.publish();
	assert.deepEqual(h.dc.titles(), ["Home", "a"]);
	assert.deepEqual(failedPaths(results), ["Docs/n.md"]);
	assert.match(results.failedFiles[0].reason, /^This note or its properties cannot be read/);
});

test("a landing note that its author withdraws during a publish is not published with a note below it", async () => {
	const h = await startPlugin({ "Docs/Sub/README.md": "R", "Docs/Sub/a.md": "A", "Docs/z.md": "Z" });
	h.onRead = (path) => {
		if (path === "Docs/z.md")
			h.write("Docs/Sub/README.md", { frontmatter: { "connie-publish": false }, body: "Private" });
	};
	assert.deepEqual(failedPaths(await h.publish("Docs/Sub/a.md")), []);
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"]);
	assert.doesNotMatch(h.dc.page("Sub").body, /Private/);
});

test("a landing note that gets a slip in its properties during a publish keeps its page", async () => {
	const path = "Docs/Sub/README.md";
	const h = await startPlugin(
		{ "Docs/a.md": "A", [path]: { frontmatter: { "connie-title": "People" } }, "Docs/Sub/x.md": "X" },
		{ batchSize: 1 },
	);
	await h.publish();
	const id = h.pageId(path);
	h.setFrontmatter(path, (fm) => (fm["connie-title"] = "Team"));
	for (const note of ["Docs/a.md", "Docs/Sub/x.md"]) h.edit(note, "New");
	h.whenWriting("a", () => h.write(path, `---\nconnie-page-id: "${id}"\ntitle: Part 2: more\n---\nR`));
	assert.deepEqual(failedPaths(await h.publish()), [path]);
	const [, folder] = h.dc.breadcrumb("x");
	assert.equal(h.dc.page(folder).id, id);
	assert.equal(h.dc.live().length, 4);
});

test("the choice in the text that is published counts, also when Obsidian still gives an older one", async () => {
	const withdrawn = {
		"opted out": { frontmatter: { "connie-publish": false }, body: "Private" },
		"with a slip": "---\nconnie-publish: false\ntitle: Part 2: more\n---\nPrivate",
		"opt-in removed": "Private",
	};
	for (const [how, note] of Object.entries(withdrawn)) {
		for (const path of ["Other/n.md", "Other/Sub/README.md"]) {
			const optedIn = { frontmatter: { "connie-publish": true }, body: "N" };
			const h = await startPlugin({ "Docs/a.md": "A", [path]: optedIn, "Other/Sub/b.md": optedIn });
			await h.publish();
			h.outOfDate.add(path);
			h.write(path, note);
			const { failedFiles } = await h.publish(undefined, true);
			assert.deepEqual(
				[...h.dc.pages.values()].filter(({ body }) => /Private/.test(body)),
				[],
				`${how}: ${path}`,
			);
			assert.deepEqual(
				failedFiles.map(({ fileName }) => fileName),
				[path],
			);
			assert.doesNotMatch(failedFiles[0].reason, /converted/, how);
		}
	}
});

test("the properties of a page belong to its text, also when Obsidian still gives older ones", async () => {
	const h = await startPlugin({ "Docs/n.md": { frontmatter: { tags: ["old"] }, body: "N" } });
	await h.publish();
	h.outOfDate.add("Docs/n.md");
	h.edit("Docs/n.md", "N again", { ...h.frontmatter("Docs/n.md"), tags: ["new"] });
	await h.publish();
	assert.match(h.dc.page("n").body, /again/);
	assert.deepEqual([...h.dc.page("n").labels], ["new"]);
	h.outOfDate.clear();
	h.write("Docs/n.md", h.text("Docs/n.md"));
	assert.equal((await h.publish()).skipped, 1, "nothing is left to do when Obsidian has taken it in");
});

test("the other notes of a folder are published when its landing note is deleted meanwhile", async () => {
	for (const isNew of [true, false]) {
		const h = await startPlugin(
			{ "Docs/Sub/a.md": "A", "Docs/Sub/b.md": "B", "Docs/Sub/README.md": "Landing", "Docs/z.md": "Z" },
			{ batchSize: 1 },
		);
		if (!isNew) await h.publish();
		h.whenWriting("a", () => h.remove("Docs/Sub/README.md"));
		const results = await h.publish(undefined, true);
		assert.deepEqual(failedPaths(results), ["Docs/Sub/README.md"]);
		assert.deepEqual(h.dc.breadcrumb("b"), ["Home", "Sub", "b"]);

		await h.publish();
		assert.match(h.dc.page("Sub").body, /pagetree/, "a folder without a landing note");
		assert.deepEqual(h.dc.titles(), ["Home", "Sub", "a", "b", "z"]);
		assert.equal((await h.publish()).skipped, 3);
	}
});

test("a note that is moved while its page is written is reported", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	h.whenWriting("a", () => h.move("Docs/a.md", "Docs/c.md"));
	const results = await h.publish();
	assert.deepEqual(publishedPaths(results), ["Docs/b.md"]);
	assert.match(results.failedFiles[0].reason, /moved or deleted during the publish/);
});

test("a folder page that is written in a later batch is not called a failure", async () => {
	const h = await startPlugin({ "Docs/Sub/a.md": "A", "Docs/Sub/b.md": "B", "Docs/z.md": "Z" }, { batchSize: 1 });
	let refusals = 1;
	h.dc.intercept = (r) =>
		r.method === "PUT" && r.body?.title === "Sub" && refusals-- > 0 ? failure(500, "Oops") : undefined;
	assert.deepEqual((await h.publish()).failedFiles, []);
	assert.doesNotMatch(h.dc.page("Sub").body, /not published yet/);
});

test("a note can be published when the landing note above it cannot be converted or read", async () => {
	for (const [state, settings] of [
		["published before", READ_LATE],
		["new", READ_LATE],
		["published before", {}],
		["new", {}],
	] as const) {
		const h = await startPlugin(FOLDER, settings);
		if (state === "published before") await h.publish();
		h.unreadable.add("Docs/Sub/index.md");
		h.edit("Docs/Sub/a.md", "A again");
		const results = await h.publish("Docs/Sub/a.md");
		assert.deepEqual([publishedPaths(results), results.failedFiles], [["Docs/Sub/a.md"], []], state);
		assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"], state);
		if (state === "published before") assert.match(h.dc.page("Sub").body, /Landing/);
	}
});

test("disabling the plugin stops a publish before the next batch, and before anything is trashed", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/c.md": "C", "Docs/gone.md": "G" },
		{ batchSize: 1, onDeletedNote: "trash" },
	);
	await h.publish();
	h.remove("Docs/gone.md");
	for (const note of ["a", "b", "c"]) h.edit(`Docs/${note}.md`, "Changed");
	h.dc.intercept = (r) => (r.method === "PUT" ? void h.plugin.onunload() : undefined);

	const results = await h.publish();

	assert.deepEqual(publishedPaths(results), ["Docs/a.md"], "the batch that was being written is finished");
	assert.doesNotMatch(h.dc.page("b").body, /Changed/);
	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.ok(shown.notices.some((notice) => notice.startsWith("Confluence publish stopped")));
});

test("disabling the plugin also stops the comparison of unchanged notes", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	await h.publish();
	h.dc.intercept = () => void h.plugin.onunload();
	assert.equal((await h.publish()).skipped, 0);
});

test("settings changed during a publish apply to the next one", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { batchSize: 1 });
	h.dc.intercept = () => {
		h.plugin.settings.confluenceParentId = "555";
		return undefined;
	};
	const results = await h.publish();
	assert.deepEqual(results.failedFiles, []);
	assert.equal(h.plugin.settings.confluenceParentId, "555");
	assert.ok(h.plugin.history.publishedPages["Docs/b.md"].hash);
});

test("typed paths may have stray slashes and backslashes", async () => {
	const h = await startPlugin(
		{ "Docs/Sub/a.md": "A", "Docs/Sub/b.md": "[top](/a.md)", "Docs/c.md": "C", "Docs/rules.txt": "a.md" },
		{ folderToPublish: "\\Docs\\Sub/", excludeListFile: "/Docs//rules.txt" },
	);
	assert.deepEqual(publishedPaths(await h.publish()), ["Docs/Sub/b.md"]);
});

test("only one publish runs at a time, and an error that ends it is shown", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	const { ribbonAction } = h.plugin as unknown as { ribbonAction: () => Promise<void> };
	await quietly(() => Promise.all([ribbonAction(), ribbonAction()]));
	assert.equal(h.dc.bodyWrites(h.dc.page("a").id), 1);
	assert.equal(shown.modals.length, 1);
	assert.ok(shown.notices.some((notice) => /already running/.test(notice)));

	await h.configure({ confluenceParentId: "999" });
	await quietly(() => ribbonAction());
	const { outcome } = shown.modals[1] as { outcome?: unknown };
	assert.ok(outcome instanceof Error);
	assert.match(outcome.message, /Could not read the parent page \(999\)/);
});

test("a folder page that is not finished is tried again on the next publish", async () => {
	const failures: Record<string, (r: MockRequest, id: string | undefined) => boolean> = {
		"it was not written": (r) => r.method === "PUT" && r.body?.title === "B",
		"it was not moved": (r, id) => r.path.startsWith(`/api/content/${id}/move/`),
	};
	for (const [what, isHit] of Object.entries(failures)) {
		const h = await startPlugin({ "Docs/A/B/x.md": "X", "Docs/A/B/y.md": "Y", "Docs/z.md": "Z" });
		const idOfB = () => h.dc.live().find(({ title }) => title === "B")?.id;
		h.dc.intercept = (r) => (isHit(r, idOfB()) ? failure(500, "Oops") : undefined);
		await h.publish();
		h.dc.intercept = undefined;

		const { skipped } = await h.publish();

		assert.deepEqual(h.dc.breadcrumb("B"), ["Home", "A", "B"], what);
		assert.doesNotMatch(h.dc.page("B").body, /not published yet/, what);
		assert.equal(skipped, 2, `one note brings the folder along: ${what}`);
		assert.equal((await h.publish()).skipped, 3, what);
	}
});

test("a landing note that gets another name makes room for its folder's page", async () => {
	for (const batchSize of [1, 2, 20]) {
		const h = await startPlugin(
			{ "Docs/Sub/README.md": "Landing", "Docs/Sub/a.md": "A", "Docs/Sub/Deep/b.md": "B", "Docs/z.md": "Z" },
			{ batchSize },
		);
		await h.publish();
		const { id } = h.dc.page("Sub");
		h.move("Docs/Sub/README.md", "Docs/Sub/overview.md");

		const results = await h.publish();

		assert.deepEqual(results.failedFiles, []);
		assert.equal(h.dc.bodyWrites(id), 1);
		assert.equal(h.dc.page("overview").id, id);
		assert.deepEqual(h.dc.breadcrumb("overview"), ["Home", "Sub", "overview"]);
		assert.deepEqual(h.dc.breadcrumb("b"), ["Home", "Sub", "Deep", "b"]);
		assert.equal((await h.publish()).skipped, 4);
	}
});

test("a note that made room for its folder's page, and is edited meanwhile, is published again", async () => {
	for (const batchSize of [1, 20]) {
		const h = await startPlugin(
			{ "Docs/Sub/README.md": "First", "Docs/Sub/a.md": "A", "Docs/z.md": "Z" },
			{ ...READ_LATE, batchSize },
		);
		await h.publish();
		h.move("Docs/Sub/README.md", "Docs/Sub/overview.md");
		h.edit("Docs/Sub/overview.md", "Second");
		h.whenWriting("overview", () => h.edit("Docs/Sub/overview.md", "Third"));
		await h.publish();
		assert.match(h.dc.page("overview").body, /Second/);

		await h.publish();
		assert.match(h.dc.page("overview").body, /Third/, `batches of ${batchSize}`);
	}
});

test("a note that made room for its folder's page is not reported again in its own batch", async () => {
	for (const batchSize of [1, 2, 20]) {
		const h = await startPlugin(
			{ "Docs/Sub/README.md": "Landing", "Docs/Sub/a.md": "A", "Docs/z.md": "Z" },
			{ batchSize },
		);
		await h.publish();
		h.write("Docs/Sub/index.md", "New landing");
		assert.deepEqual((await h.publish()).failedFiles, [], `batches of ${batchSize}`);
		assert.match(h.dc.page("Sub").body, /New landing/);
		assert.match(h.dc.page("README").body, /Landing/);
	}
});

test("notes that each take the title of the next are all published at once", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/c.md": "C" });
	await h.publish();
	h.move("Docs/c.md", "Docs/d.md");
	h.move("Docs/b.md", "Docs/c.md");
	h.move("Docs/a.md", "Docs/b.md");
	assert.deepEqual((await h.publish()).failedFiles, []);
	assert.match(h.dc.page("b").body, /A/);
});

test("a page that Confluence refuses to make does not fail the others", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/hidden.md": "H" });
	h.dc.addPage({ title: "hidden", lastEditor: "alice" });
	// What an account sees that may not read the page.
	h.dc.intercept = (r) => (r.query.get("title") === "hidden" ? { status: 200, json: { results: [] } } : undefined);
	const results = await h.publish();
	assert.deepEqual(publishedPaths(results), ["Docs/a.md", "Docs/b.md"]);
	assert.match(results.failedFiles[0].reason, /Could not create its page in Confluence\. HTTP 400/);
});

test("a full publish reports the notes that Obsidian has not indexed", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "A", "Docs/b.md": "B", "Docs/drafts/c.md": "C" },
		{ excludeGlobs: ["drafts/"] },
	);
	for (const path of ["Docs/b.md", "Docs/drafts/c.md"]) h.unindexed.add(path);
	const results = await h.publish();
	assert.deepEqual(failedPaths(results), ["Docs/b.md"]);
	assert.match(results.failedFiles[0].reason, /not indexed this note yet/);
});

test("a pinned landing page stays where it is when its note cannot be converted", async () => {
	const h = await startPlugin(
		{
			"Docs/Sub/README.md": { frontmatter: { "connie-dont-change-parent-page": true }, body: "Landing" },
			"Docs/Sub/a.md": "A",
			"Docs/z.md": "Z",
		},
		READ_LATE,
	);
	await h.publish();
	h.dc.page("Sub").parent = h.dc.page("z").id;
	h.unreadable.add("Docs/Sub/README.md");
	h.edit("Docs/Sub/a.md", "A again");
	await h.publish();
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "z", "Sub", "a"]);
});

test("a refused move of a landing note that has not changed is reported once, and tried again", async () => {
	const h = await startPlugin(
		{ "Docs/Sub/index.md": "S", "Docs/Sub/a.md": "A", "Docs/Sub/b.md": "B", "Docs/z.md": "Z" },
		{ batchSize: 1 },
	);
	await h.publish();
	h.dc.page("Sub").parent = h.dc.page("z").id;
	for (const path of ["Docs/Sub/a.md", "Docs/Sub/b.md"]) h.edit(path, "Again");
	h.dc.intercept = ({ path }) => (path.includes("/move/") ? failure(403, "No") : undefined);
	assert.deepEqual(problemsOf(await h.publish()), ["page-not-moved: Docs/Sub/index.md"]);
	h.dc.intercept = undefined;
	await h.publish();
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"]);
	assert.equal((await h.publish()).skipped, 4);
});

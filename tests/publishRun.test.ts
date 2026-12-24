import { test } from "node:test";
import assert from "node:assert/strict";

import type { MockRequest } from "./support/mockDataCenter";
import { failure, publishedPaths, shown, startPlugin } from "./support/pluginHarness";

const kinds = (results: { diagnostics?: { kind: string; sourcePath: string }[] }) =>
	(results.diagnostics ?? []).map(({ kind, sourcePath }) => `${kind}: ${sourcePath}`);

// The landing note comes last, so earlier batches need its page before its own batch.
const FOLDER = { "Docs/Sub/a.md": "A", "Docs/Sub/b.md": "B", "Docs/x/c.md": "C", "Docs/Sub/index.md": "Landing" };

test("each page is written once, however many batches need its folder", async () => {
	const h = await startPlugin(FOLDER, { batchSize: 1 });
	const results = await h.publish();
	assert.deepEqual(results.failedFiles, []);
	assert.deepEqual(publishedPaths(results), Object.keys(FOLDER));
	for (const title of ["Sub", "x", "a"]) assert.equal(h.dc.bodyWrites(h.dc.page(title).id), 1, title);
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

test("a move that Confluence rejects is reported and tried again", async () => {
	const h = await startPlugin(FOLDER);
	h.dc.intercept = (r) => (r.path.includes("/move/") ? failure(403, "Not permitted") : undefined);
	const results = await h.publish();
	assert.deepEqual(results.failedFiles, []);
	assert.ok(kinds(results).includes("page-not-moved: Docs/Sub/a.md"));

	h.dc.intercept = undefined;
	await h.publish();
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"]);
});

test("a Confluence that ignores moves is reported once, and unchanged notes are still skipped", async () => {
	const h = await startPlugin(FOLDER);
	h.dc.intercept = (r) => (r.path.includes("/move/") ? { status: 200, json: {} } : undefined);
	assert.deepEqual(kinds(await h.publish()), ["page-not-moved: (folder structure)"]);
	assert.equal((await h.publish()).skipped, 4);
});

test("a folder page that cannot be written is reported by the name of its folder", async () => {
	const h = await startPlugin(FOLDER);
	h.dc.intercept = (r) => (r.method === "PUT" && r.body?.title === "x" ? failure(500, "No") : undefined);
	const { failedFiles } = await h.publish();
	assert.deepEqual(failedFiles, [{ fileName: '(folder "x")', reason: "HTTP 500: No" }]);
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
	assert.deepEqual(kinds(results), ["attachment-failed: Docs/a.md"]);

	h.dc.intercept = undefined;
	assert.deepEqual(publishedPaths(await h.publish()), ["Docs/a.md"]);
	assert.deepEqual(
		h.dc.page("a").attachments.map(({ title }) => title),
		["run.py"],
	);
});

test("without folder pages, every note is directly under the parent page, in any batch size", async () => {
	for (const batchSize of [1, 20]) {
		const h = await startPlugin(
			{
				"Docs/README.md": "[script](run.py)",
				"Docs/run.py": "print(1)",
				"Docs/Sub/b.md": "B",
				"Docs/Sub/c.md": "C",
				"Docs/Other/Sub.md": "A note with the name of a folder",
			},
			{ preserveFolderStructure: false, attachLinkedFiles: true, publishRootLanding: true, batchSize },
		);
		const results = await h.publish();
		assert.deepEqual([results.failedFiles, results.diagnostics], [[], []]);
		const titles = h.dc.live().map(({ title }) => title);
		assert.deepEqual(titles.sort(), ["Home", "README", "Sub", "b", "c"]);
		for (const title of ["README", "Sub", "b", "c"]) assert.deepEqual(h.dc.breadcrumb(title), ["Home", title]);
		assert.equal(h.dc.page("Home").body, "");
		assert.match(h.dc.page("Sub").body, /name of a folder/);
		assert.equal(h.dc.page("README").attachments.length, 1);
	}
});

test("without folder pages, a page has everything that it has with them", async () => {
	const notes = {
		"Docs/README.md": "Start",
		"Docs/a.md": [
			"See [[b#Part]] and ![[dot.svg]]",
			"| a | b |\n|---|---|\n| **1** | $x$ |",
			"- item\n  ## In a list",
			"> [!note] Mind\n> this",
		].join("\n\n"),
		"Docs/dot.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"></svg>',
		"Docs/Sub/b.md": "## Part",
	};
	const bodies = async (preserveFolderStructure: boolean) => {
		const h = await startPlugin(notes, { preserveFolderStructure });
		assert.deepEqual((await h.publish()).failedFiles, []);
		return ["README", "a", "b"].map((title) => h.dc.page(title).body);
	};
	const flat = await bodies(false);
	assert.deepEqual(flat, await bodies(true));
	assert.match(flat[1], /<ri:attachment .*<table .*<h2>In a list/);
});

for (const preserveFolderStructure of [true, false]) {
	test(`a note that cannot be converted does not hold up the others, ${preserveFolderStructure ? "with" : "without"} folder pages`, async () => {
		for (const batchSize of [1, 20]) {
			const h = await startPlugin(
				{
					"Docs/Sub/a.md": "A",
					"Docs/Sub/README.md": { frontmatter: { "connie-content-type": "wiki" } },
					"Docs/Sub/z.md": "Z",
					"Docs/b.md": { frontmatter: { "connie-content-type": "wiki" } },
					"Docs/c.md": "C",
				},
				{ preserveFolderStructure, batchSize },
			);
			const results = await h.publish();
			assert.deepEqual(publishedPaths(results).sort(), ["Docs/Sub/a.md", "Docs/Sub/z.md", "Docs/c.md"]);
			assert.deepEqual(results.failedFiles.map(({ fileName }) => fileName).sort(), ["Docs/Sub/README.md", "Docs/b.md"]);
			for (const { reason } of results.failedFiles)
				assert.match(reason, /^Could not be converted\. Its connie-content-type is "wiki"/);

			h.edit("Docs/Sub/README.md", "Text", {});
			assert.deepEqual(publishedPaths(await h.publish()), ["Docs/Sub/README.md"]);
			if (preserveFolderStructure) assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"]);
		}
	});
}

test("a note deleted during a publish is reported as that", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { batchSize: 1 });
	h.dc.intercept = (r) => {
		if (r.method === "PUT" && r.body?.title === "a") h.remove("Docs/b.md");
		return undefined;
	};
	const { failedFiles } = await h.publish();
	assert.match(failedFiles[0].reason, /moved or deleted during the publish/);
});

test("a note that is moved while its page is written is reported", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	h.dc.intercept = (r) => {
		if (r.method === "PUT" && r.body?.title === "a") h.move("Docs/a.md", "Docs/c.md");
		return undefined;
	};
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
	for (const state of ["published before", "new"]) {
		const h = await startPlugin(FOLDER);
		if (state === "published before") await h.publish();
		h.setFrontmatter("Docs/Sub/index.md", (fm) => (fm["connie-content-type"] = "wiki"));
		h.edit("Docs/Sub/a.md", "A again");
		const results = await h.publish("Docs/Sub/a.md");
		assert.deepEqual([publishedPaths(results), results.failedFiles], [["Docs/Sub/a.md"], []], state);
		assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"], state);
		if (state === "published before") assert.match(h.dc.page("Sub").body, /Landing/);
		h.unreadable.add("Docs/Sub/index.md");
		assert.deepEqual((await h.publish("Docs/Sub/a.md")).failedFiles, [], state);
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
	h.dc.intercept = () => void h.plugin.onunload();

	const results = await h.publish();

	assert.equal(results.filesUploadResult.length, 0, "it stopped while choosing the notes");
	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.ok(shown.notices.some((notice) => notice.startsWith("Confluence publish stopped")));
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
	assert.ok(h.plugin.settings.publishedPages["Docs/b.md"].hash);
});

test("typed paths may have stray slashes and backslashes", async () => {
	const h = await startPlugin(
		{ "Docs/Sub/a.md": "A", "Docs/Sub/b.md": "[top](/a.md)", "Docs/c.md": "C", "Docs/rules.txt": "a.md" },
		{ folderToPublish: "\\Docs\\Sub/", excludeListFile: "/Docs//rules.txt" },
	);
	assert.deepEqual(publishedPaths(await h.publish()), ["Docs/Sub/b.md"]);
});

test("a label vocabulary without terms is reported, and labels are not filtered", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": { frontmatter: { tags: ["radar"] } }, "Docs/b.md": "B", "terms.txt": "radar\new\n" },
		{ labelAllowlistFile: "terms.txt" },
	);
	assert.deepEqual(kinds(await h.publish()), ["setting-unusable: (settings)"]);
	assert.deepEqual([...h.dc.page("a").labels], ["radar"]);
});

test("only one publish runs at a time, and an error that ends it is shown", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	const { ribbonAction } = h.plugin as unknown as { ribbonAction: () => Promise<void> };
	await h.quietly(() => Promise.all([ribbonAction(), ribbonAction()]));
	assert.equal(h.dc.bodyWrites(h.dc.page("a").id), 1);
	assert.equal(shown.modals.length, 1);
	assert.ok(shown.notices.some((notice) => /already running/.test(notice)));

	await h.configure({ confluenceParentId: "999" });
	await h.quietly(() => ribbonAction());
	assert.equal(shown.modals.length, 2);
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

		const { failedFiles, filesUploadResult } = await h.publish();

		assert.deepEqual(failedFiles, []);
		assert.equal(new Set(filesUploadResult.map((r) => r.adfFile.absoluteFilePath)).size, filesUploadResult.length);
		assert.equal(h.dc.page("overview").id, id);
		assert.deepEqual(h.dc.breadcrumb("overview"), ["Home", "Sub", "overview"]);
		assert.deepEqual(h.dc.breadcrumb("b"), ["Home", "Sub", "Deep", "b"]);
		assert.equal((await h.publish()).skipped, 4);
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
	const { failedFiles } = await h.publish();
	assert.deepEqual(
		failedFiles.map(({ fileName }) => fileName),
		["Docs/b.md"],
	);
	assert.match(failedFiles[0].reason, /not indexed this note yet/);
});

test("a pinned landing page stays where it is when its note cannot be converted", async () => {
	const h = await startPlugin({
		"Docs/Sub/README.md": { frontmatter: { "connie-dont-change-parent-page": true }, body: "Landing" },
		"Docs/Sub/a.md": "A",
		"Docs/z.md": "Z",
	});
	await h.publish();
	h.dc.page("Sub").parent = h.dc.page("z").id;
	h.setFrontmatter("Docs/Sub/README.md", (fm) => (fm["connie-content-type"] = "wiki"));
	h.edit("Docs/Sub/a.md", "A again");
	await h.publish();
	assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "z", "Sub", "a"]);
});

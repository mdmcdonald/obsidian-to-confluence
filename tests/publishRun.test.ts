import { test } from "node:test";
import assert from "node:assert/strict";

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
		{ assetLinkMode: "attach" },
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

test("without folder pages, files are not linked as attachments and the parent page is not touched", async () => {
	const h = await startPlugin(
		{ "Docs/README.md": "[script](run.py)", "Docs/run.py": "print(1)", "Docs/Sub/b.md": "B" },
		{ preserveFolderStructure: false, assetLinkMode: "attach", publishRootLanding: true },
	);
	const results = await h.publish();
	assert.ok(kinds(results).includes("asset-link-dropped: Docs/README.md"));
	assert.equal(h.dc.page("Home").body, "");
});

test("a note deleted during a publish is reported as that", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { batchSize: 1 });
	h.dc.intercept = (r) => {
		if (r.method === "PUT" && r.body?.title === "a") h.remove("Docs/b.md");
		return undefined;
	};
	const { failedFiles } = await h.publish();
	assert.match(failedFiles[0].reason, /moved or deleted during the publish/);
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
	assert.deepEqual(kinds(await h.publish()), ["settings-file-unusable: terms.txt"]);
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

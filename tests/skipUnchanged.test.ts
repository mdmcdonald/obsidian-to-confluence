import { test } from "node:test";
import assert from "node:assert/strict";

import { failedPaths, failure, problemsOf, publishedPaths, startPlugin, type Harness } from "./support/pluginHarness";

const VAULT = {
	"Docs/radar/index.md": { frontmatter: { id: "kb:Radar" }, body: "Radar text" },
	"Docs/radar/Antenna.md": { frontmatter: { parent: "kb:Radar" }, body: "See [[index]]" },
	"Docs/lidar/Mirror.md": "Text",
	"Docs/top.md": "Text",
};

test("a second publish without changes writes nothing", async () => {
	const h = await startPlugin(VAULT);
	const first = await h.publish();
	assert.equal(first.failedFiles.length, 0);

	const second = await h.publish();
	assert.equal(second.skipped, 4);
	assert.deepEqual(publishedPaths(second), []);
	assert.deepEqual(
		h.dc.requests.filter((r) => r.method !== "GET"),
		[],
	);
});

test("after a restart, what was published is still known, and so are the settings", async () => {
	const h = await startPlugin(VAULT);
	await h.publish();
	await h.configure({ batchSize: 7 });
	const before = h.stored;
	assert.equal(before.batchSize, 7);
	await h.boot(before);
	await h.plugin.saveSettings();
	assert.deepEqual(h.stored, before);
	assert.equal((await h.publish()).skipped, 4);
});

test("only the changed note is published again", async () => {
	const h = await startPlugin(VAULT);
	await h.publish();
	h.edit("Docs/top.md", "New text");
	const results = await h.publish();
	assert.deepEqual(publishedPaths(results), ["Docs/top.md"]);
	assert.equal(results.skipped, 3);
});

test("a changed image publishes the note that shows it", async () => {
	const drawing = (width: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="9"></svg>`;
	const h = await startPlugin({ "Docs/a.md": "![[a.svg]]", "Docs/b.md": "Text", "Docs/a.svg": drawing(9) });
	await h.publish();
	assert.deepEqual(publishedPaths(await h.publish()), []);
	h.write("Docs/a.svg", drawing(5));
	assert.deepEqual(publishedPaths(await h.publish()), ["Docs/a.md"]);
	assert.match(h.dc.page("a").body, /ac:width="5"/);
});

test("a changed linked file is attached again, though the text of the note is the same", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "[script](run.py)", "Docs/b.md": "Text", "Docs/run.py": "print(1)" },
		{ attachLinkedFiles: true },
	);
	await h.publish();
	const hashes = () => h.dc.page("a").attachments.map(({ metadata }) => metadata.comment);
	const before = hashes();
	h.write("Docs/run.py", "print(2)");
	assert.deepEqual(publishedPaths(await h.publish()), ["Docs/a.md"]);
	assert.notDeepEqual(hashes(), before);
});

test("only the command that forces it writes a note that has not changed", async () => {
	const h = await startPlugin({ "Docs/a.md": "A" });
	await h.publish();
	h.dc.requests = [];
	await h.run("publish-all");
	assert.equal(h.dc.bodyWrites(h.pageId("Docs/a.md")), 0);
	await h.run("force-publish-all");
	assert.equal(h.dc.bodyWrites(h.pageId("Docs/a.md")), 1);
});

test("a note that has its page id is not written to", async () => {
	const h = await startPlugin(VAULT);
	await h.publish();
	for (const path of Object.keys(VAULT)) h.readOnly.add(path);
	assert.deepEqual(problemsOf(await h.publish(undefined, true)), []);
});

test("renaming a link's target publishes the pages that link to it", async () => {
	const h = await startPlugin({ "Docs/a.md": "To [[b]]", "Docs/b.md": "B", "Docs/c.md": "C" });
	await h.publish();
	h.setFrontmatter("Docs/b.md", (frontmatter) => (frontmatter["connie-title"] = "Better"));
	const results = await h.publish();
	assert.deepEqual(publishedPaths(results).sort(), ["Docs/a.md", "Docs/b.md"]);
	assert.match(h.dc.page("a").body, /ri:content-title="Better"/);
});

test("a setting that changes the pages publishes all of them again", async () => {
	const h = await startPlugin(VAULT);
	await h.publish();
	await h.configure({ latexRendering: "fallback" });
	assert.equal((await h.publish()).skipped, 0);
	await h.configure({ batchSize: 7 });
	assert.equal((await h.publish()).skipped, 4);
});

test("after the command to forget what was published, every note is sent, and lost pages are left alone", async () => {
	const h = await startPlugin(VAULT, { onDeletedNote: "trash" });
	await h.publish();
	h.remove("Docs/lidar/Mirror.md");
	await h.run("forget-published");
	assert.deepEqual(h.stored.publishedPages, {});

	const results = await h.publish();
	assert.deepEqual([results.failedFiles, results.skipped], [[], 0]);
	assert.equal(publishedPaths(results).length, 3);
	assert.deepEqual(h.dc.trashedTitles(), []);
	assert.equal((await h.publish()).skipped, 3);
});

test("a folder page that is replaced takes its unchanged notes with it", async () => {
	const h = await startPlugin({ "Docs/A/sub/x.md": "X", "Docs/B/y.md": "Y" });
	await h.publish();
	assert.deepEqual(h.dc.breadcrumb("x"), ["Home", "A", "sub", "x"]);

	// A second "sub" makes the plugin tell the two folder pages apart by title.
	h.write("Docs/B/sub/z.md", "Z");
	await h.publish();
	assert.deepEqual(h.dc.breadcrumb("x"), ["Home", "A", "A / sub", "x"]);
	assert.deepEqual(h.dc.breadcrumb("z"), ["Home", "B", "B / sub", "z"]);
});

test("unchanged notes follow when their folder gets another page", async () => {
	for (const onDeletedNote of ["trash", "report"] as const) {
		const h = await startPlugin(
			{ "Docs/Sub/README.md": "Old", "Docs/Sub/overview.md": "New", "Docs/Sub/a.md": "A", "Docs/z.md": "Z" },
			{ onDeletedNote },
		);
		await h.publish();
		const old = h.dc.page("Sub");
		h.remove("Docs/Sub/README.md");
		h.move("Docs/Sub/overview.md", "Docs/Sub/README.md");
		await h.publish();
		if (onDeletedNote === "report") h.dc.trash(old); // as the message tells the author to
		await h.publish();
		assert.match(h.dc.page("Sub").body, /New/);
		assert.deepEqual(h.dc.breadcrumb("a"), ["Home", "Sub", "a"]);
		assert.equal((await h.publish()).skipped, 3);
	}
});

test("the folders below follow as well", async () => {
	const changes: Record<string, (h: Harness) => unknown> = {
		"landing note replaced": (h) => {
			h.move("Docs/Sub/README.md", "Docs/guide.md");
			h.write("Docs/Sub/README.md", "New");
		},
		"page deleted in Confluence": (h) => {
			h.dc.trash(h.dc.page("Sub"));
			h.edit("Docs/Sub/README.md", "New");
		},
	};
	for (const [change, apply] of Object.entries(changes)) {
		for (const first of [undefined, "Docs/Sub/README.md"]) {
			const what = `${change}, first ${first ?? "all"}`;
			const h = await startPlugin({
				"Docs/Sub/README.md": "Old",
				"Docs/Sub/Deep/b.md": "B",
				"Docs/Sub/Deep/Deeper/c.md": "C",
				"Docs/z.md": "Z",
			});
			await h.publish();
			apply(h);
			await h.publish(first);
			await h.publish();
			assert.deepEqual(h.dc.breadcrumb("b"), ["Home", "Sub", "Deep", "b"], what);
			assert.deepEqual(h.dc.breadcrumb("c"), ["Home", "Sub", "Deep", "Deeper", "c"], what);
			assert.match(h.dc.page("Sub").body, /New/, what);
			assert.deepEqual((await h.publish()).published, [], what);
		}
	}
});

test("notes do not stay below the page of a landing note that has gone to another folder", async () => {
	const withdrawals = {
		"opted out": { frontmatter: { "connie-publish": false }, body: "R" },
		slip: "---\ntitle: Part 2: more\n---\nR",
	};
	for (const [why, withdrawn] of Object.entries(withdrawals)) {
		for (const note of ["Docs/Sub/a.md", "Docs/Sub/Deep/a.md"]) {
			const h = await startPlugin({ "Docs/Sub/README.md": "R", [note]: "A", "Docs/z.md": "Z" });
			await h.publish();
			const { id } = h.dc.page("Sub");
			h.write("Docs/Sub/README.md", withdrawn);
			await h.publish();
			assert.deepEqual((await h.publish()).published, [], `${why}: nothing changes meanwhile`);

			h.move("Docs/Sub/README.md", "Docs/Other/guide.md");
			h.write("Docs/Other/guide.md", { frontmatter: { "connie-page-id": id }, body: "R" });
			await h.publish();
			assert.deepEqual(h.dc.breadcrumb("guide"), ["Home", "Other", "guide"], `${why}, ${note}`);
			assert.deepEqual(h.dc.breadcrumb("a").slice(0, 2), ["Home", "Sub"], `${why}, ${note}`);
			assert.deepEqual((await h.publish()).published, [], `${why}, ${note}`);
		}
	}
});

test("a folder page deleted in Confluence comes back with its text and its notes", async () => {
	const h = await startPlugin({
		"Docs/Sub/README.md": "S",
		"Docs/Sub/a.md": "A",
		"Docs/Sub/b.md": "B",
		"Docs/z.md": "Z",
	});
	await h.publish();
	h.dc.trash(h.dc.page("Sub"));
	h.edit("Docs/Sub/a.md", "A again");
	const one = await h.publish("Docs/Sub/a.md");
	assert.deepEqual(publishedPaths(one).sort(), ["Docs/Sub/README.md", "Docs/Sub/a.md"]);
	assert.match(h.dc.page("Sub").body, /S/);
	const all = await h.publish();
	assert.deepEqual([publishedPaths(all), all.skipped], [["Docs/Sub/b.md"], 3]);
	assert.deepEqual(h.dc.breadcrumb("b"), ["Home", "Sub", "b"]);
	assert.equal((await h.publish()).skipped, 4);
});

test("a folder page without a landing note that is deleted in Confluence gets its notes back", async () => {
	const h = await startPlugin({ "Docs/Sub/a.md": "A", "Docs/Sub/b.md": "B", "Docs/z.md": "Z" });
	await h.publish();
	h.dc.trash(h.dc.page("Sub"));
	h.edit("Docs/Sub/a.md", "A again");
	const results = await h.publish();
	assert.deepEqual([publishedPaths(results), results.skipped], [["Docs/Sub/a.md", "Docs/Sub/b.md"], 1]);
	assert.deepEqual(h.dc.breadcrumb("b"), ["Home", "Sub", "b"]);
	assert.equal((await h.publish()).skipped, 3);

	h.dc.trash(h.dc.page("Sub"));
	await h.publish("Docs/Sub/a.md");
	assert.deepEqual(publishedPaths(await h.publish()), ["Docs/Sub/b.md"], "after one note was published on its own");
	assert.deepEqual(h.dc.breadcrumb("b"), ["Home", "Sub", "b"]);
});

test("a note that points at another page is published there", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	await h.publish();
	const other = h.dc.addPage({ title: "Adopted" });
	h.dc.page("b").title = "Old copy of b"; // titles are unique in a space
	h.setFrontmatter("Docs/b.md", (frontmatter) => (frontmatter["connie-page-id"] = other.id));
	const results = await h.publish();
	assert.deepEqual(publishedPaths(results), ["Docs/b.md"]);
});

test("a note without a page id, as after a fresh checkout, is still recognised as unchanged", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	await h.publish();
	for (const path of ["Docs/a.md", "Docs/b.md"]) {
		h.setFrontmatter(path, (frontmatter) => delete frontmatter["connie-page-id"]);
	}
	assert.equal((await h.publish()).skipped, 2);
});

test("a note that failed is tried again, though it has not changed", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" });
	await h.publish();
	const pageId = h.pageId("Docs/b.md");
	h.dc.intercept = (request) =>
		request.method === "PUT" && request.path.endsWith(`/content/${pageId}`) ? failure(500, "down") : undefined;
	h.edit("Docs/b.md", "B again");
	await h.publish(undefined, true);
	h.edit("Docs/b.md", "B"); // back to what the last good publish recorded
	h.dc.intercept = undefined;
	const results = await h.publish();
	assert.ok(publishedPaths(results).includes("Docs/b.md"));
});

test("a published note that cannot be read any more is reported, and not taken for unchanged", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { titleSource: "filename" });
	await h.publish();
	h.unreadable.add("Docs/b.md");
	const results = await h.publish();
	assert.deepEqual([failedPaths(results), results.skipped], [["Docs/b.md"], 1]);
});

test("a note that is published or fails after all is not counted as unchanged", async () => {
	const notes = { "Docs/Sub/README.md": "S", "Docs/Sub/a.md": "A", "Docs/Sub/b.md": "B", "Docs/z.md": "Z" };
	const counts = async (h: Harness) => {
		const { published, failedFiles, skipped } = await h.publish();
		return { published: published.length, failed: failedFiles.length, skipped };
	};
	const deleted = await startPlugin(notes);
	await deleted.publish();
	deleted.dc.trash(deleted.dc.page("Sub"));
	deleted.edit("Docs/Sub/a.md", "A again");
	assert.deepEqual(await counts(deleted), { published: 3, failed: 0, skipped: 1 });

	const refused = await startPlugin(notes);
	await refused.publish();
	const { id } = refused.dc.page("Sub");
	refused.dc.intercept = ({ method, path }) =>
		method === "GET" && path === `/api/content/${id}` ? failure(403, "No") : undefined;
	refused.edit("Docs/Sub/a.md", "A again");
	assert.deepEqual(await counts(refused), { published: 0, failed: 2, skipped: 2 });
});

test("a note that is edited during a publish and changed back later is published again", async () => {
	const h = await startPlugin({ "Docs/a.md": "A", "Docs/b.md": "B" }, { batchSize: 1 });
	h.whenWriting("a", () => h.edit("Docs/b.md", "Withdrawn"));
	await h.publish();
	assert.match(h.dc.page("b").body, /Withdrawn/);
	h.edit("Docs/b.md", "B");
	assert.deepEqual(publishedPaths(await h.publish()), ["Docs/b.md"]);
	assert.match(h.dc.page("b").body, /<p>B<\/p>/);
});

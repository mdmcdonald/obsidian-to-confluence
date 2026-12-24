import { test } from "node:test";
import assert from "node:assert/strict";

import { failure, publishedPaths, startPlugin } from "./support/pluginHarness";

const VAULT = {
	"Docs/radar/index.md": { frontmatter: { id: "se:Radar" }, body: "Radar text" },
	"Docs/radar/Antenna.md": { frontmatter: { parent: "se:Radar" }, body: "See [[index]]" },
	"Docs/ew/Jamming.md": "Text",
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
	await h.configure({ childrenMacro: "all" });
	assert.equal((await h.publish()).skipped, 0);
	await h.configure({ batchSize: 7 });
	assert.equal((await h.publish()).skipped, 4);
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

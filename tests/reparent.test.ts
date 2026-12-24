import { test } from "node:test";
import assert from "node:assert/strict";

import { planReparents, type PlacedPage } from "../src/reparent";
import { MockDataCenter, PARENT_ID, startPlugin } from "./support/pluginHarness";

const isNew = () => false;

/** A page that should be in FOLDER, which is directly under TOP. */
function page(currentParent: string[], file: Partial<PlacedPage["file"]> = {}): PlacedPage {
	return {
		file: { pageId: "P", pageTitle: "Page", absoluteFilePath: "p.md", contentType: "page", frontmatter: {}, ...file },
		ancestors: ["TOP", "FOLDER"],
		existingPageData: { ancestors: currentParent.map((id) => ({ id })) },
	};
}

test("only a page that is not under its folder is moved", () => {
	assert.deepEqual(planReparents([page(["TOP", "FOLDER"])], isNew), []);
	const move = { pageId: "P", targetId: "FOLDER", title: "Page", path: "p.md" };
	for (const current of [["TOP"], ["TOP", "ELSEWHERE"], []]) {
		assert.deepEqual(planReparents([page(current)], isNew), [move]);
	}
	assert.deepEqual(
		planReparents([{ ...page([]), ancestors: [] }], isNew),
		[],
		"the parent page has no place of its own",
	);
});

test("a blog post has no parent, and a page the author pinned stays where it is", () => {
	const pinned = { frontmatter: { "connie-dont-change-parent-page": true } };
	assert.deepEqual(planReparents([page(["TOP", "ELSEWHERE"], { contentType: "blogpost" })], isNew), []);
	assert.deepEqual(planReparents([page(["TOP", "ELSEWHERE"], pinned)], isNew), []);
	assert.deepEqual(planReparents([page([], pinned)], isNew), [], "at the top of the space");
	assert.equal(planReparents([page(["TOP"], pinned)], isNew).length, 1, "a new page starts under the parent page");
	assert.equal(planReparents([page([], pinned)], () => true).length, 1, "or has no parent at all");
});

test("a pinned note's new page is put in its folder, wherever the server makes it", async () => {
	for (const newPageParent of [PARENT_ID, null]) {
		const dc = new MockDataCenter();
		dc.newPageParent = newPageParent;
		const pinned = "---\nconnie-dont-change-parent-page: true\n---\nA";
		const h = await startPlugin({ "Docs/Sub/a.md": pinned, "Docs/z.md": "Z" }, {}, dc);
		await h.publish();
		assert.deepEqual(dc.breadcrumb("a"), ["Home", "Sub", "a"]);
	}
});

const NOTES = { "Docs/index.md": "Home", "Docs/One/a.md": "A", "Docs/Two/Three/b.md": "B" };

for (const usesAncestors of [false, true]) {
	test(`folders are nested on a Confluence that ${usesAncestors ? "follows" : "ignores"} ancestors`, async () => {
		const dc = new MockDataCenter();
		dc.usesAncestorsOnCreate = usesAncestors;
		const h = await startPlugin(NOTES, { publishRootLanding: true }, dc);
		const moved = () => dc.requests.filter(({ path }) => path.includes("/move/")).map(({ path }) => path.split("/")[3]);

		assert.deepEqual((await h.publish()).failedFiles, []);
		assert.deepEqual(dc.breadcrumb("b"), ["Home", "Two", "Three", "b"]);
		assert.deepEqual(dc.breadcrumb("a"), ["Home", "One", "a"]);
		const misplaced = ["a", "Three", "b"].map((title) => dc.page(title).id);
		assert.deepEqual(moved().sort(), usesAncestors ? [] : misplaced.sort(), "nothing directly under the parent page");
		assert.equal(dc.page("Home").id, PARENT_ID);

		await h.publish(undefined, true);
		assert.deepEqual(moved(), [], "every page is in its place now");
	});
}

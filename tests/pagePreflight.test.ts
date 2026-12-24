import { test } from "node:test";
import assert from "node:assert/strict";

import type { LocalAdfFile } from "@markdown-confluence/lib/dist/Publisher.js";
import type { FolderTreeNode } from "../src/folderTree";
import { checkPages, type PreflightContext, type RemotePage } from "../src/pagePreflight";

const TOP = "TOP";

const page = (path: string, title: string, children: FolderTreeNode[] = [], extra = {}): FolderTreeNode => ({
	name: title,
	children,
	file: { absoluteFilePath: path, pageTitle: title, pageId: undefined, contentType: "page", ...extra } as LocalAdfFile,
});
const folder = (title: string, children: FolderTreeNode[]) => page(`__folder__/${title}`, title, children);
const root = (...children: FolderTreeNode[]) => page("__folder__/r", "Parent", children);

const inside = (id: string, title: string): RemotePage => ({ id, title, ancestorIds: ["HOME", TOP] });
const outside = (id: string, title: string): RemotePage => ({ id, title, ancestorIds: ["HOME", "ELSEWHERE"] });

/** A space holding these pages, and a record of what was looked up. */
function space(pages: RemotePage[], more: Partial<PreflightContext> = {}) {
	const lookups: string[] = [];
	const context: PreflightContext = {
		pageById: async (id) => {
			lookups.push(`#${id}`);
			return pages.find((p) => p.id === id);
		},
		pageByTitle: async (title) => {
			lookups.push(title);
			return pages.find((p) => p.title === title);
		},
		parentPageId: TOP,
		ownerOf: () => undefined,
		titleOf: () => undefined,
		...more,
	};
	return { context, lookups };
}

/** Title → page id of every page that is left, "new" when it has to be created. */
function outcome(tree: FolderTreeNode): Record<string, string> {
	const below = (node: FolderTreeNode): [string, string][] =>
		node.children.flatMap((child) => [[child.file.pageTitle, child.file.pageId ?? "new"], ...below(child)]);
	return Object.fromEntries(below(tree));
}

test("each page is found by id, else by title, else it is new", async () => {
	const { context, lookups } = space([inside("1", "A"), inside("2", "B")]);
	const { tree, refused } = await checkPages(
		root(page("a.md", "A", [], { pageId: "1" }), folder("B", [page("c.md", "C")])),
		context,
	);
	assert.deepEqual(outcome(tree), { A: "1", B: "2", C: "new" });
	assert.deepEqual(refused, []);
	assert.deepEqual(lookups.sort(), ["#1", "B", "C"], "nothing is looked up twice, and the root not at all");
});

test("a page that has gone from Confluence is made again", async () => {
	const { context } = space([]);
	const { tree } = await checkPages(root(page("a.md", "A", [], { pageId: "1" })), context);
	assert.deepEqual(outcome(tree), { A: "new" });
});

test("a folder's landing note is refused by name, with the notes below it", async () => {
	const { context } = space([outside("9", "Radar")]);
	const { refused } = await checkPages(root(page("radar/index.md", "Radar", [page("radar/x.md", "X")])), context);
	assert.deepEqual(
		refused.map(({ path }) => path),
		["radar/index.md", "radar/x.md"],
	);
});

test("a title held outside the parent page takes out its own branch and nothing else", async () => {
	const { context } = space([outside("9", "Radar")]);
	const { tree, refused } = await checkPages(
		root(folder("Radar", [page("x.md", "X"), folder("Sub", [page("y.md", "Y")])]), page("o.md", "Other")),
		context,
	);
	assert.deepEqual(outcome(tree), { Other: "new" });
	assert.deepEqual(
		refused.map(({ path }) => path),
		["x.md", "y.md"],
		"folder pages are not notes",
	);
	for (const { reason } of refused) {
		assert.match(reason, /^Its folder page "Radar" cannot be published\. .*page 9, which is not under the parent page/);
	}
});

test("a title that is the parent page's own gets advice about the note, not about that page", async () => {
	const { context } = space([{ id: TOP, title: "Home", ancestorIds: ["HOME"] }]);
	const { refused } = await checkPages(root(page("a.md", "Home")), context);
	assert.match(refused[0].reason, /title of the parent page itself\. Give this note another title\.$/);
});

test("a page that belongs to another note is not taken over", async () => {
	const { context } = space([inside("7", "Nodes")], { ownerOf: () => "radar/Nodes.md", titleOf: () => "Nodes" });
	const own = await checkPages(root(page("radar/Nodes.md", "Nodes")), context);
	assert.deepEqual(own.refused, []);
	const other = await checkPages(root(page("land/Nodes.md", "Nodes")), context);
	assert.deepEqual(other.refused, [
		{
			path: "land/Nodes.md",
			reason:
				'"Nodes" is also the title of "radar/Nodes.md", and titles are unique in a Confluence space. Change one of them.',
		},
	]);
});

test("a title that another note is about to give up is worth waiting for", async () => {
	const { context } = space([inside("7", "Plan")], { ownerOf: () => "Plan 2025.md", titleOf: () => "Plan 2025" });
	const { refused } = await checkPages(root(page("Plan.md", "Plan")), context);
	assert.equal(refused[0].waitsFor, "Plan 2025.md");
});

test("a page id copied from another note is refused before the page is touched", async () => {
	const { context, lookups } = space([inside("1", "Note")], { ownerOf: () => "Note.md" });
	const { refused } = await checkPages(root(page("Note 1.md", "Note 1", [], { pageId: "1" })), context);
	assert.match(refused[0].reason, /belongs to "Note\.md"\. If this note is a copy, remove connie-page-id/);
	assert.deepEqual(lookups, []);
});

test("a note that is given a new title may not take a title that is in use", async () => {
	const { context } = space([inside("1", "One"), outside("2", "Two")]);
	const { refused } = await checkPages(root(page("a.md", "Two", [], { pageId: "1" })), context);
	assert.match(refused[0].reason, /already used by Confluence page 2/);
});

test("of two notes with one title in a batch, the first is published", async () => {
	const { context } = space([]);
	const { tree, refused } = await checkPages(root(page("a.md", "Same"), page("b.md", "Same")), context);
	assert.deepEqual(outcome(tree), { Same: "new" });
	assert.deepEqual(
		refused.map(({ path }) => path),
		["b.md"],
	);
});

test("a lookup that fails takes out one note", async () => {
	const { context } = space([]);
	const { tree, refused } = await checkPages(root(page("a.md", "A"), page("b.md", "B", [], { pageId: "5" })), {
		...context,
		pageById: async () => {
			throw new Error("HTTP 403");
		},
	});
	assert.deepEqual(outcome(tree), { A: "new" });
	assert.deepEqual(refused, [{ path: "b.md", reason: "Could not look up its page in Confluence. HTTP 403" }]);
});

test("blog posts are not checked against page titles", async () => {
	const { context, lookups } = space([outside("9", "News")]);
	const { tree } = await checkPages(root(page("n.md", "News", [], { contentType: "blogpost" })), context);
	assert.deepEqual(outcome(tree), { News: "new" });
	assert.deepEqual(lookups, []);
});

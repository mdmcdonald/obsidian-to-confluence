import { test } from "node:test";
import assert from "node:assert/strict";

import type { LocalAdfFile } from "@markdown-confluence/lib/dist/Publisher.js";
import type { FolderTreeNode } from "../src/folderTree";
import { checkPages, createMissingPages, type PreflightContext, type RemotePage } from "../src/pagePreflight";

const TOP = "TOP";

const page = (path: string, title: string, children: FolderTreeNode[] = [], extra = {}): FolderTreeNode => ({
	name: title,
	children,
	file: {
		absoluteFilePath: path,
		pageTitle: title,
		pageId: undefined,
		contentType: "page",
		frontmatter: {},
		...extra,
	} as LocalAdfFile,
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
		aboveParentPage: ["HOME"],
		ownerOf: () => undefined,
		isRecorded: () => false,
		titleOf: () => undefined,
		foreignIdOf: () => undefined,
		pageOfHeldBackLanding: () => undefined,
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
	for (const holder of [outside("2", "Two"), inside("2", "Two")]) {
		const { context } = space([inside("1", "One"), holder]);
		const { refused } = await checkPages(root(page("a.md", "Two", [], { pageId: "1" })), context);
		assert.match(refused[0].reason, /already used by Confluence page 2/);
	}
});

test("a page id that leads to an unrelated page is refused", async () => {
	const note = (extra = {}) => root(page("a.md", "A", [], { pageId: "1", ...extra }));
	const unrelated = await checkPages(note(), space([outside("1", "Theirs")]).context);
	assert.match(unrelated.refused[0].reason, /is the page "Theirs", which is not under the parent page/);

	const related = {
		"it has the title": space([outside("1", "A")]),
		"it is in the tree": space([inside("1", "Old title")]),
		"it was published before": space([outside("1", "Old title")], { isRecorded: () => true }),
	};
	for (const [why, { context }] of Object.entries(related)) {
		assert.deepEqual(outcome((await checkPages(note(), context)).tree), { A: "1" }, why);
	}
	const pinned = note({ frontmatter: { "connie-dont-change-parent-page": true } });
	assert.deepEqual(outcome((await checkPages(pinned, space([outside("1", "Theirs")]).context)).tree), { A: "1" });
});

test("a note is not published into the parent page or a page above it", async () => {
	for (const pageId of [TOP, "HOME"]) {
		const { context, lookups } = space([]);
		const { refused } = await checkPages(root(page("a.md", "A", [], { pageId })), context);
		assert.match(refused[0].reason, /is the parent page or a page above it/);
		assert.deepEqual(lookups, []);
	}
});

test("a note that still holds its folder's title is published in place of the folder", async () => {
	const { context } = space([inside("1", "Sub")], {
		ownerOf: (id) => (id === "1" ? "Sub/old.md" : undefined),
		titleOf: (path) => (path === "Sub/old.md" ? "old" : undefined),
	});
	const { tree, refused, lifted } = await checkPages(
		root(folder("Sub", [page("Sub/a.md", "a"), page("Sub/old.md", "old", [], { pageId: "1" })]), page("z.md", "z")),
		context,
	);
	assert.deepEqual(
		tree.children.map(({ file }) => file.absoluteFilePath),
		["Sub/old.md", "z.md"],
	);
	assert.deepEqual(lifted, ["Sub/old.md"]);
	assert.deepEqual(
		refused.map(({ path, waitsFor }) => [path, waitsFor]),
		[["Sub/a.md", "Sub/old.md"]],
	);
});

test("the page of a landing note that cannot be published still holds its folder's notes", async () => {
	const { context } = space([inside("1", "The whole of Sub")], {
		ownerOf: () => "Sub/README.md",
		pageOfHeldBackLanding: (path) => (path === "__folder__/Sub" ? "1" : undefined),
	});
	const { tree } = await checkPages(root(folder("Sub", [page("Sub/a.md", "a")])), context);
	assert.deepEqual(outcome(tree), { Sub: "1", a: "new" });
	const other = await checkPages(root(page("Other/x.md", "The whole of Sub")), context);
	assert.match(other.refused[0].reason, /used by the page of "Sub\/README\.md", which is not published now/);
});

test("an id from another address is right when the title fits it as well", async () => {
	const post = page("a.md", "News", [], { contentType: "blogpost" });
	const { context } = space([outside("7", "News")], { foreignIdOf: () => "7" });
	assert.deepEqual(outcome((await checkPages(root(post), context)).tree), { News: "7" });
	const elsewhere = space([outside("8", "News")], { foreignIdOf: () => "7" });
	assert.match(
		(await checkPages(root(post), elsewhere.context)).refused[0].reason,
		/There is a blog post "News" already/,
	);
	const taken = space([outside("7", "News")], { foreignIdOf: () => "7", ownerOf: () => "b.md", titleOf: () => "News" });
	assert.match((await checkPages(root(post), taken.context)).refused[0].reason, /is also the title of "b\.md"/);
});

test("two titles that differ only in case do not share a page", async () => {
	const { context } = space([]);
	const { tree, refused } = await checkPages(root(folder("Radar", []), page("radar.md", "radar")), context);
	assert.deepEqual(outcome(tree), { Radar: "new" });
	assert.match(refused[0].reason, /"radar" is also the title of "\(folder "Radar"\)"/);
});

test("missing pages are made parents first, and one that cannot be made takes out its own branch", async () => {
	const made: [string, string][] = [];
	const { tree, refused } = await createMissingPages(
		root(
			folder("Sub", [page("Sub/a.md", "a"), page("Sub/b.md", "b", [], { pageId: "7" })]),
			folder("Bad", [page("Bad/c.md", "c")]),
		),
		TOP,
		async ({ pageTitle }, parentId) => {
			if (pageTitle === "Bad") throw new Error("HTTP 400");
			made.push([pageTitle, parentId]);
			return `new ${pageTitle}`;
		},
	);
	assert.deepEqual(made, [
		["Sub", TOP],
		["a", "new Sub"],
	]);
	assert.deepEqual(outcome(tree), { Sub: "new Sub", a: "new a", b: "7" });
	assert.deepEqual(refused, [
		{
			path: "Bad/c.md",
			reason: 'Its folder page "Bad" cannot be published. Could not create its page in Confluence. HTTP 400',
		},
	]);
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

test("a blog post only replaces the post of its own note", async () => {
	const post = (path: string, extra = {}) => root(page(path, "News", [], { contentType: "blogpost", ...extra }));
	const types: string[] = [];
	const { context } = space([outside("9", "News")]);
	const { pageByTitle } = context;
	context.pageByTitle = (title, type) => {
		types.push(type);
		return pageByTitle(title, type);
	};
	assert.match((await checkPages(post("n.md"), context)).refused[0].reason, /set connie-page-id to 9 in this note/);
	assert.deepEqual(outcome((await checkPages(post("n.md", { pageId: "9" }), context)).tree), { News: "9" });
	context.ownerOf = () => "n.md";
	assert.deepEqual(outcome((await checkPages(post("n.md"), context)).tree), { News: "9" });
	context.titleOf = () => "News of January";
	assert.equal((await checkPages(post("new.md"), context)).refused[0].waitsFor, "n.md");
	assert.deepEqual([...new Set(types)], ["blogpost"]);
});

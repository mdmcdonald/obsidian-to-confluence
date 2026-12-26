import { test } from "node:test";
import assert from "node:assert/strict";

import { deriveStructure, buildTree, isFolderPagePath, type FolderTreeNode } from "../src/folderTree";
import { PublishIndex } from "../src/publishIndex";
import { DEFAULT_SETTINGS } from "../src/settings";
import type { LocalAdfFile } from "@markdown-confluence/lib/dist/Publisher.js";

// ---------------------------------------------------------------------------
// deriveStructure
// ---------------------------------------------------------------------------

test("deriveStructure finds folders and their landing notes", () => {
	const s = deriveStructure(["root/A/readme.md", "root/A/x.md", "root/B/sub/y.md", "root/top.md"]);
	assert.equal(s.root, "root");
	assert.deepEqual(s.folders, ["root/A", "root/B", "root/B/sub"], "parents first");
	// README in A is its landing file
	assert.equal(s.landings.get("root/A"), "root/A/readme.md");
	// B/sub has no readme/index/eponymous → no landing
	assert.equal(s.landings.has("root/B/sub"), false);
});

// ---------------------------------------------------------------------------
// buildTree
// ---------------------------------------------------------------------------

const BLANK = { type: "doc" as const, version: 1 as const, content: [] };

const titleOf = (path: string) => path.split("/").pop()!.replace(/\.md$/, "");

/** A converted note. */
const page = (path: string, contents: LocalAdfFile["contents"] = BLANK) =>
	({ absoluteFilePath: path, pageTitle: titleOf(path), contents }) as LocalAdfFile;

/** The tree of a batch, as an outline of titles. A folder page without a note is in brackets. */
function outline(all: string[], batch = all, parentPageTitle?: string): string[] {
	const lines = ({ file, children }: FolderTreeNode, indent: string): string[] => {
		const line = isFolderPagePath(file.absoluteFilePath) ? `[${file.pageTitle}]` : file.pageTitle;
		return [indent + line, ...children.flatMap((child) => lines(child, `${indent}  `))];
	};
	const pages = batch.map((path) => page(path));
	return lines(buildTree(pages, { index: indexOf(all, parentPageTitle), folderFileAdf: BLANK }), "");
}

function indexOf(all: string[], parentPageTitle?: string): PublishIndex {
	const notes = all.map((path) => ({ path, frontmatter: undefined, body: "" }));
	return new PublishIndex(notes, DEFAULT_SETTINGS, parentPageTitle);
}

test("a batch of one note has every folder above it, with the titles of the whole set", () => {
	const all = ["content/radar/architecture/a.md", "content/radar/architecture/b.md", "content/lidar/architecture/a.md"];
	assert.deepEqual(outline(all, [all[0]]), ["[]", "  [radar]", "    [radar / architecture]", "      a"]);
	assert.deepEqual(outline(all), [
		"[]",
		"  [radar]",
		"    [radar / architecture]",
		"      a",
		"      b",
		"  [lidar]",
		"    [lidar / architecture]",
		"      a",
	]);
});

test("a landing note is the page of its folder, wherever it is in the batch", () => {
	const all = ["root/Guide/README.md", "root/other.md", "root/Guide/topic.md", "root/Empty/index.md"];
	assert.deepEqual(outline(all), ["[]", "  other", "  README", "    topic", "  index"]);
	assert.deepEqual(outline(all, ["root/Guide/topic.md"]), ["[]", "  [Guide]", "    topic"]);
});

test("the page of a folder shows its landing note, or else what the library puts there", () => {
	const own = (text: string) =>
		({ ...BLANK, content: [{ type: "paragraph", content: [{ type: "text", text }] }] }) as LocalAdfFile["contents"];
	const paths = ["r/Bare/x.md", "r/Guide/index.md", "r/other.md"];
	const pages = paths.map((path) => page(path, own("note")));
	const { children } = buildTree(pages, { index: indexOf(paths), folderFileAdf: own("page tree") });
	const contentsOf = (title: string) => children.find(({ file }) => file.pageTitle === title)?.file.contents;
	assert.deepEqual([contentsOf("Bare"), contentsOf("index")], [own("page tree"), own("note")]);
});

test("a publish set of one note has no folders", () => {
	assert.deepEqual(outline(["a/b/c.md"]), ["[]", "  c"]);
});

// ---------------------------------------------------------------------------
// F2 — deterministic landing selection
// ---------------------------------------------------------------------------

test("landing selection is index.md, then README.md, then the eponymous file", () => {
	// All three candidates present, in the wrong order: index wins.
	const all = deriveStructure(["r/Guide/Guide.md", "r/Guide/README.md", "r/Guide/index.md", "r/other.md"]);
	assert.equal(all.landings.get("r/Guide"), "r/Guide/index.md");

	// README beats the eponymous file.
	const readme = deriveStructure(["r/Guide/Guide.md", "r/Guide/README.md", "r/other.md"]);
	assert.equal(readme.landings.get("r/Guide"), "r/Guide/README.md");

	// The eponymous file is the last resort.
	const epon = deriveStructure(["r/Guide/Guide.md", "r/Guide/topic.md", "r/other.md"]);
	assert.equal(epon.landings.get("r/Guide"), "r/Guide/Guide.md");
});

test("landing selection is case-insensitive", () => {
	const s = deriveStructure(["r/Guide/INDEX.md", "r/Guide/topic.md", "r/other.md"]);
	assert.equal(s.landings.get("r/Guide"), "r/Guide/INDEX.md");
	const s2 = deriveStructure(["r/Guide/ReadMe.md", "r/Guide/topic.md", "r/other.md"]);
	assert.equal(s2.landings.get("r/Guide"), "r/Guide/ReadMe.md");
	// Some file systems allow both. The order in which Obsidian lists them must not matter.
	const both = ["r/Guide/readme.md", "r/Guide/README.md"];
	const [first, second] = [both, [...both].reverse()].map((paths) => deriveStructure([...paths, "r/other.md"]));
	assert.equal(first.landings.get("r/Guide"), second.landings.get("r/Guide"));
});

test("a folder with several landing candidates is reported as a conflict", () => {
	const s = deriveStructure(["r/Guide/README.md", "r/Guide/index.md", "r/other.md"]);
	assert.equal(s.landingConflicts.length, 1);
	const conflict = s.landingConflicts[0];
	assert.equal(conflict.folderRelPath, "Guide");
	// Candidates are listed in priority order, so the report can mark the winner.
	assert.deepEqual(conflict.candidates, ["r/Guide/index.md", "r/Guide/README.md"]);
	// It still resolves deterministically rather than failing.
	assert.equal(s.landings.get("r/Guide"), "r/Guide/index.md");
});

test("while the first candidate cannot be read, the folder has no landing note", () => {
	const s = deriveStructure(["r/Guide/README.md", "r/other.md"], ["r/Guide/index.md", "r/Empty/README.md"]);
	assert.deepEqual([...s.landings], []);
	assert.deepEqual(s.landingConflicts[0].candidates, ["r/Guide/index.md", "r/Guide/README.md"]);
	assert.deepEqual(s.folders, ["r/Guide"], "nothing is published in the other one");
	assert.equal(deriveStructure(["r/Guide/index.md"], ["r/Guide/README.md"]).landings.size, 1);
});

test("a folder with exactly one candidate raises no conflict", () => {
	const s = deriveStructure(["r/Guide/index.md", "r/Guide/topic.md", "r/other.md"]);
	assert.deepEqual(s.landingConflicts, []);
});

// ---------------------------------------------------------------------------
// F7 — root landing promoted into the parent page
// ---------------------------------------------------------------------------

test("the root can have a landing note, but is not a folder with a page", () => {
	const s = deriveStructure(["r/index.md", "r/a/x.md", "r/b/y.md"]);
	assert.equal(s.landings.get("r"), "r/index.md");
	assert.deepEqual(s.folders, ["r/a", "r/b"]);
});

test("the root landing note is an ordinary page, unless it goes into the parent page", () => {
	const all = ["r/index.md", "r/a/x.md"];
	assert.deepEqual(outline(all), ["[]", "  index", "  [a]", "    x"]);
	assert.deepEqual(outline(all, all, "Home"), ["index", "  [a]", "    x"]);
});

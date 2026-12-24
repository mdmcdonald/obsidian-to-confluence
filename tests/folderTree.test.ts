import { test } from "node:test";
import assert from "node:assert/strict";

import {
	deriveStructure,
	computeFolderTitles,
	buildTree,
	isFolderPagePath,
	titlesExcludingLandings,
	type BuildTreeContext,
	type FolderTreeNode,
} from "../src/folderTree";
import type { MarkdownFile } from "@markdown-confluence/lib";
import type { LocalAdfFile } from "@markdown-confluence/lib/dist/Publisher.js";

// ---------------------------------------------------------------------------
// deriveStructure
// ---------------------------------------------------------------------------

test("deriveStructure finds folders and their landing notes", () => {
	const s = deriveStructure(["root/A/readme.md", "root/A/x.md", "root/B/sub/y.md", "root/top.md"]);
	assert.equal(s.commonPath, "root");
	assert.deepEqual(s.folders.map((f) => f.relPath).sort(), ["A", "B", "B/sub"]);
	// README in A is its landing file
	assert.equal(s.indexFileByFolder.get("A"), "root/A/readme.md");
	// B/sub has no readme/index/eponymous → no landing
	assert.equal(s.indexFileByFolder.has("B/sub"), false);
});

// ---------------------------------------------------------------------------
// buildTree
// ---------------------------------------------------------------------------

const BLANK = { type: "doc" as const, version: 1 as const, content: [] };

const note = (path: string, frontmatter = {}): MarkdownFile => ({
	absoluteFilePath: path,
	fileName: path.split("/").pop()!,
	pageTitle: path.split("/").pop()!.replace(/\.md$/, ""),
	folderName: "",
	frontmatter,
	contents: "",
});

/** The tree of a batch, as an outline of titles. A folder page without a note is in brackets. */
function outline(all: string[], batch = all, context: Partial<BuildTreeContext> = {}): string[] {
	const lines = (node: FolderTreeNode, indent: string): string[] => {
		const { absoluteFilePath: path, pageTitle } = node.file;
		const line = isFolderPagePath(path) ? `[${pageTitle}]` : pageTitle;
		return [indent + line, ...node.children.flatMap((child) => lines(child, `${indent}  `))];
	};
	return lines(
		treeOf(
			all,
			batch.map((path) => note(path)),
			context,
		),
		"",
	);
}

function treeOf(all: string[], batch: MarkdownFile[], context: Partial<BuildTreeContext> = {}): FolderTreeNode {
	const structure = deriveStructure(all);
	const titles = new Map(all.map((path) => [path, note(path).pageTitle]));
	return buildTree(batch, {
		structure,
		folderTitle: computeFolderTitles(structure.folders, titlesExcludingLandings(titles, structure)).titles,
		folderFileAdf: { ...BLANK },
		convertFile: ({ pageTitle, absoluteFilePath }) =>
			({ pageTitle, absoluteFilePath, contents: { ...BLANK } }) as Partial<LocalAdfFile> as LocalAdfFile,
		...context,
	});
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
	const own = (text: string) => ({ ...BLANK, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
	const paths = ["r/Bare/x.md", "r/Guide/index.md", "r/other.md"];
	const tree = treeOf(
		paths,
		paths.map((path) => note(path)),
		{
			folderFileAdf: own("page tree"),
			convertFile: ({ absoluteFilePath }) => ({ absoluteFilePath, contents: own("note") }) as LocalAdfFile,
		},
	);
	const contentsOf = (name: string) => tree.children.find((child) => child.name === name)?.file.contents;
	assert.deepEqual([contentsOf("Bare"), contentsOf("Guide")], [own("page tree"), own("note")]);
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
	assert.equal(all.indexFileByFolder.get("Guide"), "r/Guide/index.md");

	// README beats the eponymous file.
	const readme = deriveStructure(["r/Guide/Guide.md", "r/Guide/README.md", "r/other.md"]);
	assert.equal(readme.indexFileByFolder.get("Guide"), "r/Guide/README.md");

	// The eponymous file is the last resort.
	const epon = deriveStructure(["r/Guide/Guide.md", "r/Guide/topic.md", "r/other.md"]);
	assert.equal(epon.indexFileByFolder.get("Guide"), "r/Guide/Guide.md");
});

test("landing selection is case-insensitive", () => {
	const s = deriveStructure(["r/Guide/INDEX.md", "r/Guide/topic.md", "r/other.md"]);
	assert.equal(s.indexFileByFolder.get("Guide"), "r/Guide/INDEX.md");
	const s2 = deriveStructure(["r/Guide/ReadMe.md", "r/Guide/topic.md", "r/other.md"]);
	assert.equal(s2.indexFileByFolder.get("Guide"), "r/Guide/ReadMe.md");
});

test("a folder with several landing candidates is reported as a conflict", () => {
	const s = deriveStructure(["r/Guide/README.md", "r/Guide/index.md", "r/other.md"]);
	assert.equal(s.landingConflicts.length, 1);
	const conflict = s.landingConflicts[0];
	assert.equal(conflict.folderRelPath, "Guide");
	// Candidates are listed in priority order, so the report can mark the winner.
	assert.deepEqual(conflict.candidates, ["r/Guide/index.md", "r/Guide/README.md"]);
	// It still resolves deterministically rather than failing.
	assert.equal(s.indexFileByFolder.get("Guide"), "r/Guide/index.md");
});

test("a folder with exactly one candidate raises no conflict", () => {
	const s = deriveStructure(["r/Guide/index.md", "r/Guide/topic.md", "r/other.md"]);
	assert.deepEqual(s.landingConflicts, []);
});

// ---------------------------------------------------------------------------
// F7 — root landing promoted into the parent page
// ---------------------------------------------------------------------------

test("deriveStructure identifies the root landing file but never makes it a folder", () => {
	const s = deriveStructure(["r/index.md", "r/a/x.md", "r/b/y.md"]);
	assert.equal(s.rootLandingFile, "r/index.md");
	// The root is not a folder page: only a and b are.
	assert.deepEqual(s.folders.map((f) => f.relPath).sort(), ["a", "b"]);
	assert.equal(s.indexFileByFolder.has(""), false);
});

test("the root landing note is an ordinary page, unless it goes into the parent page", () => {
	const all = ["r/index.md", "r/a/x.md"];
	assert.deepEqual(outline(all), ["[]", "  index", "  [a]", "    x"]);
	assert.deepEqual(outline(all, all, { rootLanding: "r/index.md" }), ["index", "  [a]", "    x"]);
});

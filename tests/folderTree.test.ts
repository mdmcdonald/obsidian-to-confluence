import { test } from "node:test";
import assert from "node:assert/strict";

import {
	deriveStructure,
	computeFolderTitles,
	buildTree,
	childrenMacroNode,
	isFolderPagePath,
	wantsChildrenMacro,
	titlesExcludingLandings,
	type BuildTreeContext,
	type ChildrenMacroMode,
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

test("a file at the common root is never promoted (would be lost)", () => {
	const s = deriveStructure(["root/readme.md", "root/A/x.md"]);
	assert.equal(s.commonPath, "root");
	assert.equal(s.indexFileByFolder.has(""), false); // root readme not a landing
});

test("an eponymous file (folder-named) is the folder landing page", () => {
	// sibling "Other" keeps the common path at "root" so "Radar" is a real folder
	const s = deriveStructure(["root/Radar/Radar.md", "root/Radar/x.md", "root/Other/z.md"]);
	assert.equal(s.commonPath, "root");
	assert.equal(s.indexFileByFolder.get("Radar"), "root/Radar/Radar.md");
});

// ---------------------------------------------------------------------------
// computeFolderTitles
// ---------------------------------------------------------------------------

test("folder titles are parent-qualified on collision and avoid file titles", () => {
	const s = deriveStructure(["r/radar/architecture/x.md", "r/ew/architecture/y.md", "r/standalone.md"]);
	const titles = computeFolderTitles(s.folders, ["standalone", "ew"]).titles;
	const vals = [...titles.values()];
	// both "architecture" folders are qualified symmetrically (neither bare)
	assert.equal(titles.get("radar/architecture"), "radar / architecture");
	assert.equal(titles.get("ew/architecture"), "ew / architecture");
	assert.ok(!vals.includes("architecture"));
	// all unique
	assert.equal(new Set(vals).size, vals.length);
	// "ew" folder collides with the seeded file title "ew" → must differ
	assert.notEqual(titles.get("ew"), "ew");
});

test("a uniquely-named folder keeps its bare name (stable when siblings change)", () => {
	const s = deriveStructure(["r/onlyone/x.md", "r/other/y.md"]);
	const titles = computeFolderTitles(s.folders, []).titles;
	assert.equal(titles.get("onlyone"), "onlyone");
});

test("folder titles fall back to a hash when fully qualified still collides", () => {
	const s = deriveStructure(["a/dup/f.md", "b/dup/g.md"]);
	// seed BOTH possible qualifications as taken to force the hash branch
	const titles = computeFolderTitles(s.folders, ["dup", "a / dup", "b / dup", "a", "b"]).titles;
	for (const v of titles.values()) {
		if (v.startsWith("dup")) assert.match(v, /^dup \([0-9a-f]{6}\)/);
	}
	assert.equal(new Set(titles.values()).size, titles.size);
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
		childrenMacro: "off",
		convertFile: ({ pageTitle, absoluteFilePath }) =>
			({ pageTitle, absoluteFilePath, contents: { ...BLANK } }) as Partial<LocalAdfFile> as LocalAdfFile,
		...context,
	});
}

test("a batch of one note has every folder above it, with the titles of the whole set", () => {
	const all = ["content/radar/architecture/a.md", "content/radar/architecture/b.md", "content/ew/architecture/a.md"];
	assert.deepEqual(outline(all, [all[0]]), ["[]", "  [radar]", "    [radar / architecture]", "      a"]);
	assert.deepEqual(outline(all), [
		"[]",
		"  [radar]",
		"    [radar / architecture]",
		"      a",
		"      b",
		"  [ew]",
		"    [ew / architecture]",
		"      a",
	]);
});

test("a landing note is the page of its folder, wherever it is in the batch", () => {
	const all = ["root/Guide/README.md", "root/other.md", "root/Guide/topic.md", "root/Empty/index.md"];
	assert.deepEqual(outline(all), ["[]", "  other", "  README", "    topic", "  index"]);
	assert.deepEqual(outline(all, ["root/Guide/topic.md"]), ["[]", "  [Guide]", "    topic"]);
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
// F2 — folder titles from landings and display names
// ---------------------------------------------------------------------------

/** A preferredTitle function backed by a plain map, for the tests below. */
const prefer =
	(map: Record<string, { title: string; origin: any }>) =>
	(relPath: string): { title: string; origin: any } | undefined =>
		map[relPath];

test("a folder takes its landing file's resolved title", () => {
	const s = deriveStructure(["r/radar/index.md", "r/radar/x.md", "r/other.md"]);
	const { titles, origins } = computeFolderTitles(s.folders, [], {
		preferredTitle: prefer({ radar: { title: "Radar", origin: "landing" } }),
	});
	assert.equal(titles.get("radar"), "Radar");
	assert.equal(origins.get("radar"), "landing");
});

test("two folders preferring the same title are both qualified by their parent", () => {
	const s = deriveStructure(["r/radar/layer/x.md", "r/ew/layer/y.md", "r/other.md"]);
	const preferred = {
		radar: { title: "Radar Architecture", origin: "landing" as const },
		ew: { title: "EW Architecture", origin: "landing" as const },
		"radar/layer": { title: "Operational functions (L1A)", origin: "landing" as const },
		"ew/layer": { title: "Operational functions (L1A)", origin: "landing" as const },
	};
	const { titles, origins } = computeFolderTitles(s.folders, [], { preferredTitle: prefer(preferred) });

	// The qualifier is the parent page title a reader would click, not the segment.
	assert.equal(titles.get("radar/layer"), "Radar Architecture / Operational functions (L1A)");
	assert.equal(titles.get("ew/layer"), "EW Architecture / Operational functions (L1A)");
	assert.equal(origins.get("radar/layer"), "qualified");
	// The parents themselves are unique and keep their preferred titles.
	assert.equal(titles.get("radar"), "Radar Architecture");
	assert.equal(titles.get("ew"), "EW Architecture");
	// Every title in the tree is still unique.
	const vals = [...titles.values()];
	assert.equal(new Set(vals).size, vals.length);
});

test("a preferred title colliding with a file page title is qualified too", () => {
	const s = deriveStructure(["r/radar/layer/x.md", "r/other.md"]);
	const { titles } = computeFolderTitles(s.folders, ["Operational functions"], {
		preferredTitle: prefer({
			radar: { title: "Radar", origin: "landing" },
			"radar/layer": { title: "Operational functions", origin: "landing" },
		}),
	});
	assert.notEqual(titles.get("radar/layer"), "Operational functions");
	assert.equal(titles.get("radar/layer"), "Radar / Operational functions");
});

test("segment mode reproduces the pre-existing titles exactly", () => {
	// No preferredTitle at all is the "segment" configuration.
	const s = deriveStructure(["r/radar/architecture/x.md", "r/ew/architecture/y.md", "r/standalone.md"]);
	const titles = computeFolderTitles(s.folders, ["standalone"]).titles;
	assert.equal(titles.get("radar"), "radar");
	assert.equal(titles.get("ew"), "ew");
	assert.equal(titles.get("radar/architecture"), "radar / architecture");
	assert.equal(titles.get("ew/architecture"), "ew / architecture");
});

test("a preferredTitle returning undefined falls back to the folder name", () => {
	const s = deriveStructure(["r/named/x.md", "r/plain/y.md", "r/other.md"]);
	const { titles, origins } = computeFolderTitles(s.folders, [], {
		preferredTitle: prefer({ named: { title: "A Real Name", origin: "landing" } }),
	});
	assert.equal(titles.get("named"), "A Real Name");
	assert.equal(titles.get("plain"), "plain");
	assert.equal(origins.get("plain"), "segment");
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

// ---------------------------------------------------------------------------
// F11 — Children Display macro
// ---------------------------------------------------------------------------

test("wantsChildrenMacro implements each mode", () => {
	// off: never.
	assert.equal(wantsChildrenMacro("off", true, true), false);
	assert.equal(wantsChildrenMacro("off", false, false), false);
	// all: always.
	assert.equal(wantsChildrenMacro("all", true, false), true);
	assert.equal(wantsChildrenMacro("all", false, false), true);
	// container-only: folders with no landing file.
	assert.equal(wantsChildrenMacro("container-only", false, false), true);
	assert.equal(wantsChildrenMacro("container-only", true, false), false);
	// generated-landings: only a landing marked generated.
	assert.equal(wantsChildrenMacro("generated-landings", true, true), true);
	assert.equal(wantsChildrenMacro("generated-landings", true, false), false);
	assert.equal(wantsChildrenMacro("generated-landings", false, true), false);
});

test("the children macro node is a depth-1, title-sorted inline extension", () => {
	const node: any = childrenMacroNode();
	const ext = node.content[0];
	assert.equal(ext.type, "inlineExtension");
	assert.equal(ext.attrs.extensionKey, "children");
	assert.equal(ext.attrs.extensionType, "com.atlassian.confluence.macro.core");
	assert.equal(ext.attrs.parameters.macroParams.depth.value, "1");
	assert.equal(ext.attrs.parameters.macroParams.sort.value, "title");
});

/** What a folder page consists of. */
function folderPage(name: string, childrenMacro: ChildrenMacroMode): string[] {
	const batch = [note("r/Bare/x.md"), note("r/Guide/index.md"), note("r/Made/index.md", { generated: true })];
	const all = [...batch.map((file) => file.absoluteFilePath), "r/other.md"];
	const own = (text: string) => ({ ...BLANK, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
	const tree = treeOf(all, batch, {
		childrenMacro,
		folderFileAdf: own("page tree"),
		convertFile: ({ absoluteFilePath }) => ({ absoluteFilePath, contents: own("note") }) as LocalAdfFile,
	});
	const { content }: { content: any[] } = tree.children.find((child) => child.name === name)!.file.contents;
	return content.map((block) => block.content[0].text ?? block.content[0].attrs.extensionKey);
}

test("the list of child pages replaces the page tree of a folder, and follows the text of a note", () => {
	const cases: [ChildrenMacroMode, bare: string[], guide: string[], made: string[]][] = [
		["off", ["page tree"], ["note"], ["note"]],
		["container-only", ["children"], ["note"], ["note"]],
		["generated-landings", ["page tree"], ["note"], ["note", "children"]],
		["all", ["children"], ["note", "children"], ["note", "children"]],
	];
	for (const [mode, ...expected] of cases) {
		assert.deepEqual(
			["Bare", "Guide", "Made"].map((name) => folderPage(name, mode)),
			expected,
			mode,
		);
	}
});

// ---------------------------------------------------------------------------
// F2 — a landing file's title must not compete with its own folder
// ---------------------------------------------------------------------------

test("titlesExcludingLandings drops landing files and the promoted root landing", () => {
	const s = deriveStructure(["r/index.md", "r/radar/index.md", "r/radar/x.md", "r/other.md"]);
	const titles = new Map([
		["r/index.md", "Start Here"],
		["r/radar/index.md", "Radar"],
		["r/radar/x.md", "X"],
		["r/other.md", "Other"],
	]);
	assert.deepEqual(titlesExcludingLandings(titles, s).sort(), ["Other", "Start Here", "X"]);
	assert.deepEqual(titlesExcludingLandings(titles, s, ["r/index.md"]).sort(), ["Other", "X"]);
});

test("a folder titled from its landing keeps that title instead of colliding with itself", () => {
	// Reproduces the corpus: domain/index.md is titled "Domain Knowledge" and the
	// folder wants the same. Counting the landing as a file page hashed the folder.
	const s = deriveStructure(["r/domain/index.md", "r/domain/radar/index.md", "r/domain/radar/x.md", "r/other.md"]);
	const titles = new Map([
		["r/domain/index.md", "Domain Knowledge"],
		["r/domain/radar/index.md", "Radar"],
		["r/domain/radar/x.md", "X"],
		["r/other.md", "Other"],
	]);
	const preferred = (rel: string) => {
		const landing = s.indexFileByFolder.get(rel);
		const t = landing ? titles.get(landing) : undefined;
		return t ? { title: t, origin: "landing" as const } : undefined;
	};

	// The buggy input: every title, landings included.
	const buggy = computeFolderTitles(s.folders, titles.values(), { preferredTitle: preferred });
	assert.match(buggy.titles.get("domain")!, /^Domain Knowledge \([0-9a-f]{6}\)$/);
	assert.equal(buggy.titles.get("domain/radar"), "Domain Knowledge / Radar");

	// The fixed input.
	const fixed = computeFolderTitles(s.folders, titlesExcludingLandings(titles, s), {
		preferredTitle: preferred,
	});
	assert.equal(fixed.titles.get("domain"), "Domain Knowledge");
	assert.equal(fixed.titles.get("domain/radar"), "Radar");
	assert.equal(fixed.origins.get("domain"), "landing");
	assert.equal(fixed.origins.get("domain/radar"), "landing");
});

test("a NON-landing file with the folder's preferred title still forces qualification", () => {
	const s = deriveStructure([
		"r/domain/index.md",
		"r/domain/radar/index.md",
		"r/domain/radar/x.md",
		"r/radar-overview.md",
	]);
	const titles = new Map([
		["r/domain/index.md", "Domain Knowledge"],
		["r/domain/radar/index.md", "Radar"],
		["r/domain/radar/x.md", "X"],
		["r/radar-overview.md", "Radar"], // a real page, not a landing
	]);
	const preferred = (rel: string) => {
		const landing = s.indexFileByFolder.get(rel);
		const t = landing ? titles.get(landing) : undefined;
		return t ? { title: t, origin: "landing" as const } : undefined;
	};
	const { titles: out } = computeFolderTitles(s.folders, titlesExcludingLandings(titles, s), {
		preferredTitle: preferred,
	});
	assert.equal(out.get("domain/radar"), "Domain Knowledge / Radar");
});

test("an eponymous landing no longer collides with its folder in segment mode", () => {
	// Guide/Guide.md is the landing; its basename equals the folder name. Before,
	// the folder was qualified against its own landing.
	const s = deriveStructure(["r/Guide/Guide.md", "r/Guide/topic.md", "r/other.md"]);
	const titles = new Map([
		["r/Guide/Guide.md", "Guide"],
		["r/Guide/topic.md", "topic"],
		["r/other.md", "other"],
	]);
	assert.equal(computeFolderTitles(s.folders, titlesExcludingLandings(titles, s)).titles.get("Guide"), "Guide");
});

test("a qualified or hashed folder title fits Confluence's limit", () => {
	const s = deriveStructure(["r/a/x/1.md", "r/b/x/2.md", "r/other.md"]);
	const long = "L".repeat(250);
	const { titles } = computeFolderTitles(s.folders, [], {
		preferredTitle: (folder) => (folder.endsWith("/x") ? { title: long, origin: "landing" } : undefined),
	});
	assert.deepEqual([titles.get("a/x"), titles.get("b/x")], [`a / ${long}`, `b / ${long}`]);
	const tooLong = computeFolderTitles(s.folders, [], {
		preferredTitle: (folder) => (folder.endsWith("/x") ? { title: "L".repeat(255), origin: "landing" } : undefined),
	});
	assert.deepEqual([tooLong.origins.get("a/x"), tooLong.titles.get("a/x")?.length], ["hash", 255]);
	assert.notEqual(tooLong.titles.get("a/x"), tooLong.titles.get("b/x"));
});

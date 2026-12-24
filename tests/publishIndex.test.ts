import { test } from "node:test";
import assert from "node:assert/strict";

import { PublishIndex, type NoteSource } from "../src/publishIndex";
import { DEFAULT_SETTINGS, type ObsidianPluginSettings } from "../src/settings";

type Note = { frontmatter?: Record<string, unknown>; body?: string };

/** Index notes given as path → content. `parent` is set when the root landing may be promoted. */
function indexOf(notes: Record<string, Note>, settings: Partial<ObsidianPluginSettings> = {}, parent?: string) {
	const sources = Object.entries(notes).map(
		([path, { frontmatter, body = "" }]): NoteSource => ({
			path,
			basename: (path.split("/").pop() ?? "").replace(/\.md$/, ""),
			frontmatter,
			body,
		}),
	);
	return new PublishIndex(sources, { ...DEFAULT_SETTINGS, ...settings }, parent);
}
const folderTitles = (index: PublishIndex) => index.folderTitles().map((f) => `${f.relPath}: ${f.title} [${f.origin}]`);
const problems = (index: PublishIndex) => index.diagnostics.map((d) => `${d.kind}: ${d.sourcePath}`);
const FRONTMATTER = { titleSource: "frontmatter" } as const;

test("notes that share a title all get a suffix, whatever the title came from", () => {
	const index = indexOf({
		"r/a/Overview.md": {},
		"r/b/other.md": { frontmatter: { "connie-title": "Overview" } },
		"r/c/alone.md": {},
	});
	const [a, b] = [index.titleOf("r/a/Overview.md"), index.titleOf("r/b/other.md")];
	assert.match(a ?? "", /^Overview \([0-9a-f]{6}\)$/);
	assert.match(b ?? "", /^Overview \([0-9a-f]{6}\)$/);
	assert.notEqual(a, b);
	assert.deepEqual(index.renames.map((r) => r.filePath).sort(), ["r/a/Overview.md", "r/b/other.md"]);
	assert.equal(index.plainTitleOf("r/a/Overview.md"), "Overview");
	assert.equal(index.titleOf("r/c/alone.md"), "alone");
});

test("a suffix keeps a long title within Confluence's limit", () => {
	const title = "T".repeat(255);
	const index = indexOf({
		"r/a.md": { frontmatter: { "connie-title": title } },
		"r/b.md": { frontmatter: { "connie-title": title } },
	});
	assert.equal(index.titleOf("r/a.md")?.length, 255);
	assert.notEqual(index.titleOf("r/a.md"), index.titleOf("r/b.md"));
});

test("without deduplication, notes with the same title are reported", () => {
	const index = indexOf({ "r/a/x.md": {}, "r/b/x.md": {}, "r/y.md": {} }, { deduplicateTitles: false });
	assert.equal(index.titleOf("r/a/x.md"), "x");
	assert.deepEqual(index.renames, []);
	assert.deepEqual(problems(index), ["title-not-unique: r/a/x.md", "title-not-unique: r/b/x.md"]);
});

test("landing notes carry their folder's title and are never renamed", () => {
	const index = indexOf({ "r/A/README.md": {}, "r/B/README.md": {}, "r/B/n.md": {}, "r/top.md": {} });
	assert.deepEqual(index.renames, []);
	assert.deepEqual(folderTitles(index), ["A: A [segment]", "B: B [segment]"]);
	assert.equal(index.titleOf("r/A/README.md"), "A");
});

test("without folder pages, landing notes are ordinary notes", () => {
	const index = indexOf({ "r/A/README.md": {}, "r/B/README.md": {} }, { preserveFolderStructure: false });
	assert.equal(index.renames.length, 2);
	assert.deepEqual(index.folderTitles(), []);
	assert.equal(index.titleOfFolder("r/A"), undefined);
});

test("a folder is titled from its landing note, else the display names, else its own name", () => {
	const index = indexOf(
		{
			"r/radar/index.md": { frontmatter: { title: "Radar Architecture" } },
			"r/ew/README.md": { body: "# Sonar Engineering\n" },
			"r/ew/04_Parts/a.md": {},
			"r/radar/04_Parts/b.md": {},
			"r/plain/c.md": {},
		},
		{
			...FRONTMATTER,
			folderTitleSource: "landing",
			folderToPublish: "r",
			folderDisplayNames: { "ew/04_Parts": "Sonar parts", "04_Parts": "Part catalogue", radar: "Not used" },
		},
	);
	assert.deepEqual(folderTitles(index), [
		"ew: Sonar Engineering [landing]",
		"ew/04_Parts: Sonar parts [display-map]",
		"plain: plain [segment]",
		"radar: Radar Architecture [landing]",
		"radar/04_Parts: Part catalogue [display-map]",
	]);
});

test("the path of a display name starts at the publish folder, wherever the notes are", () => {
	const settings = { folderTitleSource: "landing", folderToPublish: "Docs" } as const;
	const names = { "Eng/Radar": "Radar engineering", "Eng/Sonar": "Sonar engineering", "Other/Lab": "Laboratory" };
	const deeper = { "Docs/Eng/Radar/a.md": {}, "Docs/Eng/Sonar/b.md": {} };
	assert.deepEqual(folderTitles(indexOf(deeper, { ...settings, folderDisplayNames: names })), [
		"Radar: Radar engineering [display-map]",
		"Sonar: Sonar engineering [display-map]",
	]);
	const outside = { "Docs/Eng/Radar/a.md": {}, "Other/Lab/b.md": {} };
	assert.deepEqual(folderTitles(indexOf(outside, { ...settings, folderDisplayNames: names })), [
		"Docs: Docs [segment]",
		"Docs/Eng: Eng [segment]",
		"Docs/Eng/Radar: Radar engineering [display-map]",
		"Other: Other [segment]",
		"Other/Lab: Laboratory [display-map]",
	]);
});

test("a landing note titled from its file name says nothing about its folder", () => {
	const index = indexOf(
		{ "r/radar/index.md": {}, "r/ew/README.md": {}, "r/a.md": {} },
		{ folderTitleSource: "landing", folderDisplayNames: { ew: "Sonar Engineering" } },
	);
	assert.deepEqual(folderTitles(index), ["ew: Sonar Engineering [display-map]", "radar: radar [segment]"]);
});

test("an ordinary note gives way to a folder titled the same by its landing note", () => {
	const index = indexOf(
		{ "r/radar/index.md": { frontmatter: { title: "Radar" } }, "r/x.md": { frontmatter: { title: "Radar" } } },
		{ ...FRONTMATTER, folderTitleSource: "landing" },
	);
	assert.equal(index.titleOf("r/radar/index.md"), "Radar");
	assert.match(index.titleOf("r/x.md") ?? "", /^Radar \(/);
	assert.deepEqual(
		index.renames.map((r) => r.filePath),
		["r/x.md"],
	);
});

test("the root landing note is an ordinary page until it may be written into the parent", () => {
	const notes = { "r/index.md": { frontmatter: { id: "se:Home" } }, "r/README.md": {}, "r/A/x.md": {} };
	const off = indexOf(notes);
	assert.equal(off.rootLanding, undefined);
	assert.equal(off.titleOf("r/index.md"), "index");
	assert.equal(off.titleOfFolder("r"), undefined);
	assert.deepEqual(problems(off), [], "nothing at the root is a landing note, so nothing conflicts");

	const on = indexOf(notes, { publishRootLanding: true }, "Home page");
	assert.equal(on.rootLanding, "r/index.md");
	assert.equal(on.titleOf("r/index.md"), "Home page");
	assert.equal(on.titleOfFolder("r"), "Home page");
	assert.equal(on.titleOfId("se:Home"), "Home page");
	assert.deepEqual(problems(on), ["landing-conflict: r/index.md"]);
});

test("a folder's page is only found for a folder inside the publish set", () => {
	const index = indexOf({ "Docs/A/B/x.md": {}, "Docs/A/y.md": {} });
	assert.equal(index.titleOfFolder("Docs/A/B"), "B");
	assert.equal(index.titleOfFolder("Docs/B"), undefined, "a namesake outside the set");
	assert.equal(index.titleOfFolder("Docs"), undefined, "a folder above the set");
});

test("a shortened title is reported once, and not for a landing note that never shows it", () => {
	const long = { frontmatter: { "connie-title": "T".repeat(300) } };
	assert.deepEqual(problems(indexOf({ "r/a.md": long, "r/A/index.md": long, "r/A/x.md": {} })), [
		"title-truncated: r/a.md",
	]);
});

test("notes are found by file name in any case, and by graph id", () => {
	const index = indexOf({
		"r/b/Radar.md": { frontmatter: { id: '"se:Radar"' } },
		"r/c/radar.md": {},
		"r/A/index.md": { frontmatter: { id: 42 } },
		"r/A/x.md": {},
	});
	assert.deepEqual(index.pathsNamed("RADAR"), ["r/b/Radar.md", "r/c/radar.md"]);
	assert.deepEqual(index.pathsNamed("gone"), []);
	assert.equal(index.titleOfId("se:Radar"), index.titleOf("r/b/Radar.md"));
	assert.equal(index.titleOfId("42"), "A", "a landing note's id leads to the folder page");
	assert.equal(index.titleOfId("se:Gone"), undefined);
});

test("a landing note that does not name its folder does not compete for its own title", () => {
	const index = indexOf({ "r/README.md": {}, "r/A/README.md": {}, "r/b.md": {} }, { folderTitleSource: "landing" });
	assert.equal(index.titleOf("r/README.md"), "README");
	assert.equal(index.titleOf("r/A/README.md"), "A");
});

test("the pages above a note are identified so that a new parent shows up", () => {
	const notes = { "r/A/B/x.md": {}, "r/A/index.md": {}, "r/top.md": {} };
	const index = indexOf(notes);
	assert.deepEqual(index.parentChainOf("r/A/B/x.md"), ["r/A/index.md", "__folder__/B"]);
	assert.deepEqual(index.parentChainOf("r/A/index.md"), []);
	assert.deepEqual(index.parentChainOf("r/top.md"), []);

	// A second folder called B changes this one's title, and so its page.
	const { "r/A/B/x.md": moved } = notes;
	const renamed = indexOf({ ...notes, "r/C/B/y.md": moved });
	assert.deepEqual(renamed.parentChainOf("r/A/B/x.md"), ["r/A/index.md", "__folder__/A / B"]);
});

test("a folder that lost its landing note is recognised", () => {
	const index = indexOf({ "r/A/x.md": {}, "r/B/index.md": {}, "r/top.md": {} });
	assert.equal(index.titleOfFolderWithoutLanding("r/A/README.md"), "A");
	assert.equal(index.titleOfFolderWithoutLanding("r/A/a.md"), "A", "named like its folder");
	assert.equal(index.titleOfFolderWithoutLanding("r/A/other.md"), undefined);
	assert.equal(index.titleOfFolderWithoutLanding("r/B/README.md"), undefined, "it still has one");
	assert.equal(index.titleOfFolderWithoutLanding("r/Gone/README.md"), undefined);
	assert.equal(index.titleOfFolderWithoutLanding("other/A/README.md"), undefined, "the landing note of another folder");
});

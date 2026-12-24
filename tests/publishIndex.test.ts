import { test } from "node:test";
import assert from "node:assert/strict";

import { PublishIndex } from "../src/publishIndex";
import { DEFAULT_SETTINGS, type ObsidianPluginSettings } from "../src/settings";

type Note = { frontmatter?: Record<string, unknown>; body?: string };

/** Index notes given as path → content. `parent` is set when the root landing may be promoted. */
function indexOf(notes: Record<string, Note>, settings: Partial<ObsidianPluginSettings> = {}, parent?: string) {
	const sources = Object.entries(notes).map(([path, { frontmatter, body = "" }]) => ({ path, frontmatter, body }));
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

test("landing notes carry their folder's title and are never renamed", () => {
	const index = indexOf({ "r/A/README.md": {}, "r/B/README.md": {}, "r/B/n.md": {}, "r/top.md": {} });
	assert.deepEqual(index.renames, []);
	assert.deepEqual(folderTitles(index), ["A: A [segment]", "B: B [segment]"]);
	assert.equal(index.titleOf("r/A/README.md"), "A");
});

test("a folder is titled from its landing note, unless that is only titled from its file name", () => {
	const index = indexOf(
		{
			"r/radar/index.md": { frontmatter: { title: "Radar Architecture" } },
			"r/lidar/README.md": { body: "# Lidar systems\n" },
			"r/plain/README.md": {},
			"r/plain/nodes/c.md": {},
		},
		FRONTMATTER,
	);
	assert.deepEqual(folderTitles(index), [
		"lidar: Lidar systems [landing]",
		"plain: plain [segment]",
		"plain/nodes: nodes [segment]",
		"radar: Radar Architecture [landing]",
	]);
});

test("an ordinary note gives way to a folder titled the same by its landing note", () => {
	const index = indexOf(
		{ "r/radar/index.md": { frontmatter: { title: "Radar" } }, "r/x.md": { frontmatter: { title: "Radar" } } },
		FRONTMATTER,
	);
	assert.equal(index.titleOf("r/radar/index.md"), "Radar");
	assert.match(index.titleOf("r/x.md") ?? "", /^Radar \(/);
	assert.deepEqual(
		index.renames.map((r) => r.filePath),
		["r/x.md"],
	);
});

test("the root landing note is an ordinary page until it may be written into the parent", () => {
	const notes = { "r/index.md": {}, "r/README.md": {}, "r/A/x.md": {} };
	const off = indexOf(notes);
	assert.equal(off.rootLanding, undefined);
	assert.equal(off.titleOf("r/index.md"), "index");
	assert.equal(off.titleOfFolder("r"), undefined);
	assert.deepEqual(problems(off), [], "nothing at the root is a landing note, so nothing conflicts");

	const on = indexOf(notes, { publishRootLanding: true }, "Home page");
	assert.equal(on.rootLanding, "r/index.md");
	assert.equal(on.titleOf("r/index.md"), "Home page");
	assert.equal(on.titleOfFolder("r"), "Home page");
	assert.deepEqual(problems(on), ["landing-conflict: r/index.md"]);
});

test("a missing root landing note is only reported when there are notes and the setting asks for one", () => {
	const notes = { "r/A/x.md": {}, "r/b.md": {} };
	assert.deepEqual(problems(indexOf(notes)), []);
	assert.deepEqual(problems(indexOf({}, { publishRootLanding: true })), []);
	const [problem] = indexOf(notes, { publishRootLanding: true, folderToPublish: "r" }).diagnostics;
	assert.equal(problem.subject, 'there is no README or index note in "r"');
	assert.deepEqual(problems(indexOf({ ...notes, "r/index.md": {} }, { publishRootLanding: true })), []);
});

test("a folder's page is only found for a folder inside the publish set", () => {
	const index = indexOf({ "Docs/A/B/x.md": {}, "Docs/A/y.md": {} });
	assert.equal(index.titleOfFolder("Docs/A/B"), "B");
	assert.equal(index.titleOfFolder("Docs/B"), undefined, "a namesake outside the set");
	assert.equal(index.titleOfFolder("Docs"), undefined, "a folder above the set");
});

test("a shortened title is reported once, and not for a root landing note that never shows it", () => {
	const long = { frontmatter: { "connie-title": "T".repeat(300) } };
	const notes = { "r/index.md": long, "r/a.md": long, "r/A/index.md": {}, "r/A/x.md": {} };
	assert.deepEqual(problems(indexOf(notes, { publishRootLanding: true }, "Home")), ["title-truncated: r/a.md"]);
	assert.deepEqual(problems(indexOf({ "r/A/index.md": long, "r/b.md": {} })), ["title-truncated: r/A/index.md"]);
});

test("notes are found by file name in any case, and by their id", () => {
	const index = indexOf({
		"r/b/Radar.md": { frontmatter: { id: '"kb:Radar"' } },
		"r/c/radar.md": {},
		"r/A/index.md": { frontmatter: { id: 42 } },
		"r/A/x.md": { frontmatter: { id: "twice" } },
		"r/A/y.md": { frontmatter: { id: "twice" } },
		"r/A/z.md": { frontmatter: { id: "twice" } },
	});
	assert.deepEqual(index.pathsNamed("RADAR"), ["r/b/Radar.md", "r/c/radar.md"]);
	assert.deepEqual(index.pathsNamed("gone"), []);
	assert.deepEqual(index.pathsWithId("kb:Radar"), ["r/b/Radar.md"]);
	assert.deepEqual(index.pathsWithId("42"), ["r/A/index.md"]);
	assert.equal(index.pathsWithId("twice").length, 3);
	assert.deepEqual(index.pathsWithId(""), [], "notes without an id");
	assert.deepEqual(index.pathsWithId("kb:Gone"), []);
});

test("a landing note that does not name its folder does not compete for its own title", () => {
	const index = indexOf({ "r/README.md": {}, "r/A/README.md": {}, "r/b.md": {} });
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
	assert.equal(index.folderPageAfter("r/A/README.md"), "__folder__/A");
	assert.equal(index.folderPageAfter("r/A/a.md"), "__folder__/A", "named like its folder");
	assert.equal(index.folderPageAfter("r/A/other.md"), undefined);
	assert.equal(index.folderPageAfter("r/B/README.md"), undefined, "it still has one");
	assert.equal(index.folderPageAfter("r/Gone/README.md"), undefined);
	assert.equal(index.folderPageAfter("other/A/README.md"), undefined, "the landing note of another folder");
});

test("folders that share a title get their parent's title in front, all of them", () => {
	const named = (title: string) => ({ frontmatter: { "connie-title": title } });
	const bare = indexOf({ "r/radar/layer/x.md": {}, "r/lidar/layer/y.md": {}, "r/alone.md": {} });
	assert.deepEqual(folderTitles(bare), [
		"lidar: lidar [segment]",
		"lidar/layer: lidar / layer [qualified]",
		"radar: radar [segment]",
		"radar/layer: radar / layer [qualified]",
	]);
	const landings = indexOf({
		"r/radar/index.md": named("Radar basics"),
		"r/radar/layer/index.md": named("Getting started"),
		"r/lidar/layer/index.md": named("Getting started"),
		"r/other.md": {},
	});
	assert.deepEqual(folderTitles(landings), [
		"lidar: lidar [segment]",
		"lidar/layer: lidar / Getting started [qualified]",
		"radar: Radar basics [landing]",
		"radar/layer: Radar basics / Getting started [qualified]",
	]);
	const deep = indexOf({ "r/a/x/dup/1.md": {}, "r/b/x/dup/2.md": {}, "r/other.md": {} });
	assert.equal(deep.titleOfFolder("r/a/x/dup"), "x / dup");
	assert.equal(deep.titleOfFolder("r/b/x/dup"), "b / x / dup", "one more folder, as the first has taken the short one");
});

test("a folder whose title is taken, with its parents' titles as well, gets a short code", () => {
	const named = (title: string) => ({ frontmatter: { "connie-title": title } });
	const index = indexOf({ "r/a/dup/f.md": named("a / dup"), "r/b/dup/g.md": {}, "r/n.md": named("B") });
	const titles = folderTitles(index);
	assert.match(titles[1], /^a\/dup: dup \([0-9a-f]{6}\) \[hash\]$/);
	assert.match(titles[2], /^b: b \([0-9a-f]{6}\) \[hash\]$/, "a note has it, and there is no folder above");
	assert.equal(titles[3], "b/dup: b / dup [qualified]", "the parent's own title, without its code");
});

test("a folder title fits Confluence's limit, whatever is added to it", () => {
	const shared = (title: string) => {
		const landing = { frontmatter: { "connie-title": title } };
		return indexOf({ "r/a/x/index.md": landing, "r/b/x/index.md": landing, "r/other.md": {} });
	};
	const long = "L".repeat(250);
	assert.equal(shared(long).titleOfFolder("r/a/x"), `a / ${long}`);
	const longest = shared("L".repeat(255));
	const [a, b] = [longest.titleOfFolder("r/a/x"), longest.titleOfFolder("r/b/x")];
	assert.match(a ?? "", /^L{243}\.\.\. \([0-9a-f]{6}\)$/);
	assert.notEqual(a, b);
});

test("a root landing note does not take a title from a folder once it is the parent page", () => {
	const notes = { "r/index.md": { frontmatter: { "connie-title": "Radar" } }, "r/Radar/x.md": {}, "r/b.md": {} };
	assert.match(folderTitles(indexOf(notes))[0], /\[hash\]$/);
	assert.deepEqual(folderTitles(indexOf(notes, { publishRootLanding: true }, "Home")), ["Radar: Radar [segment]"]);
});

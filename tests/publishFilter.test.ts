import { test } from "node:test";
import assert from "node:assert/strict";

import {
	compileExcludes,
	isExcluded,
	isHeldBack,
	matchesExclusion,
	NOT_PUBLISHED_REASON,
	parseExcludeFile,
	publishStatus,
	type PublishScope,
	type PublishStatus,
} from "../src/publishFilter";
import { parseYaml } from "./support/obsidianStub";

// ---------------------------------------------------------------------------
// Glob semantics (F3)
// ---------------------------------------------------------------------------

test("** crosses directory boundaries, * does not", () => {
	const deep = compileExcludes(["**/_drafts/**"]).excludes;
	assert.equal(deep("a/b/_drafts/note.md"), true);
	assert.equal(deep("_drafts/note.md"), true);
	assert.equal(deep("a/_drafts/deep/nested/note.md"), true);
	assert.equal(deep("a/drafts/note.md"), false);

	// A single * never swallows the separator, so an anchored pattern stays
	// within one directory level.
	const anchored = compileExcludes(["notes/*.md"]).excludes;
	assert.equal(anchored("notes/a.md"), true);
	assert.equal(anchored("notes/deep/a.md"), false);
});

test("a pattern with no slash matches at any depth, like .gitignore", () => {
	const p = compileExcludes(["*.canvas"]).excludes;
	assert.equal(p("board.canvas"), true);
	assert.equal(p("a/b/board.canvas"), true);
	assert.equal(p("board.md"), false);
	// Spelling the depth out explicitly is equivalent.
	assert.equal(compileExcludes(["**/*.canvas"]).excludes("a/b/board.canvas"), true);
});

test("? matches exactly one character and [] is a character class", () => {
	const q = compileExcludes(["note?.md"]).excludes;
	assert.equal(q("note1.md"), true);
	assert.equal(q("note.md"), false);
	assert.equal(q("note12.md"), false);

	const cls = compileExcludes(["draft[0-9].md"]).excludes;
	assert.equal(cls("draft7.md"), true);
	assert.equal(cls("draftx.md"), false);
});

test("a bare directory name excludes everything beneath it", () => {
	const p = compileExcludes(["_templates"]).excludes;
	assert.equal(p("_templates"), true);
	assert.equal(p("_templates/note.md"), true);
	assert.equal(p("_templates/deep/note.md"), true);
	assert.equal(p("templates/note.md"), false);
});

test("a leading ! re-includes, and the last matching pattern wins", () => {
	const p = compileExcludes(["archive/**", "!archive/keep/**"]).excludes;
	assert.equal(p("archive/old.md"), true);
	assert.equal(p("archive/keep/important.md"), false);

	// Order matters: reversing the pair re-excludes the carve-out.
	const reversed = compileExcludes(["!archive/keep/**", "archive/**"]).excludes;
	assert.equal(reversed("archive/keep/important.md"), true);
});

test("an asterisk too many, and brackets that make no class, are read as they stand", () => {
	const matches = (pattern: string, path: string) => compileExcludes([pattern]).excludes(path);
	assert.equal(matches("/a***.md", "a/b/c.md"), true);
	assert.equal(matches("/a[.md", "a[.md"), true);
	assert.equal(matches("/a[].md", "a[].md"), true);
	assert.equal(matches("/a[!b].md", "ab.md"), false);
	assert.equal(matches("/a[!b].md", "ac.md"), true);
	assert.equal(matches("/a[\\].md", "a\\.md"), true);
	assert.equal(matches("/$&.md", "$&.md"), true);
});

test("matching is case-sensitive and uses POSIX separators", () => {
	const p = compileExcludes(["Archive/**"]).excludes;
	assert.equal(p("Archive/note.md"), true);
	assert.equal(p("archive/note.md"), false);
});

test("blank lines and a bare ! are ignored; an empty list excludes nothing", () => {
	const p = compileExcludes(["", "   ", "!", "drafts/**"]).excludes;
	assert.equal(p("drafts/x.md"), true);
	assert.equal(p("other/x.md"), false);
	assert.equal(compileExcludes([]).excludes("anything.md"), false);
});

test("regex metacharacters in a pattern are literal", () => {
	const p = compileExcludes(["notes (old)/**"]).excludes;
	assert.equal(p("notes (old)/x.md"), true);
	assert.equal(p("notes old/x.md"), false);
	const { excludes } = compileExcludes(["a"]);
	assert.deepEqual(["a", "ab", "ba"].map(excludes), [true, false, false], "nor does it match a longer name");
});

test("a line of a list that is written the wrong way is no pattern", () => {
	for (const line of [
		...'- drafts/;+ drafts/;– drafts/;• drafts/;exclude:;---;{;["drafts/"]'.split(";"),
		...["drafts/,", "drafts/,old/", "drafts/, old/", "drafts/ old/", "*.txt, *.md", "a\nb", "Work\u0007rchive/"],
		...["drafts/**, old/**", "drafts/*,old/*", "drafts/** old/**", "drafts/; old/", "drafts/;old/", "drafts/|old/"],
		...["drafts/a.md, old/b.md", "*.canvas, drafts/", "/{drafts,old}/**", "[drafts/**, old/**]", "“drafts/”", "„a“"],
		...["-\u00a0drafts/", "-\tdrafts/"],
		...['"drafts/', 'drafts/"', '!"drafts/"', '"drafts/",', "'Ann''s notes/'", "drafts\\", "\\#1/"],
	]) {
		assert.deepEqual(compileExcludes(["a/", line]).invalid, [line], line);
	}
	const names = ["Berlin, Germany/", "Smith, *.md", "* (copy).md", "'24 plans/", "Students'", 'The "big" plan/'];
	names.push("Team #1/", "-old/", "2024", "  a/ ", "[-a]- b.md", "/a[\\].md", "The “big” plan/", "A, B and C/");
	names.push("drafts/* (copy).md", "**/* (copy).md", "Meetings/* notes.md", "/** (old).md", "drafts/*/x.md");
	assert.deepEqual(compileExcludes(names).invalid, []);
	for (const [pattern, folder] of [
		["? Inbox/", "+ Inbox"],
		["?templates}/", "{templates}"],
		["?Ann? notes/", '"Ann" notes'],
	]) {
		assert.equal(compileExcludes([pattern]).excludes(`a/${folder}/b.md`), true, "the way out in the message");
	}
});

test("an accent or a no-break space matches, however it is written", () => {
	assert.equal(compileExcludes(["Cafe\u0301/"]).excludes("Caf\u00e9/a.md"), true);
	assert.equal(compileExcludes(["Old\u00a0team\u202fnotes/"]).excludes("Old team notes/a.md"), true);
});

test("patterns are relative to the publish folder, not the vault root", () => {
	// The caller passes "topics/radar/index.md" for the vault path
	// "Docs/topics/radar/index.md", so a pattern naming the publish folder
	// itself must NOT match.
	const p = compileExcludes(["topics/**"]).excludes;
	assert.equal(p("topics/radar/index.md"), true);
	assert.equal(p("Docs/topics/radar/index.md"), false);
});

test("a trailing slash names a directory at any depth", () => {
	const p = compileExcludes(["drafts/"]).excludes;
	assert.equal(p("drafts/x.md"), true);
	assert.equal(p("a/b/drafts/deep/x.md"), true);
	assert.equal(p("drafts.md"), false);
	assert.equal(compileExcludes(["notes/drafts/"]).excludes("a/notes/drafts/x.md"), false, "an inner slash anchors it");
});

test("a leading slash anchors to the publish folder, and a leading ./ is ignored", () => {
	for (const pattern of ["/drafts", "/drafts/", "/drafts/**"]) {
		const p = compileExcludes([pattern]).excludes;
		assert.equal(p("drafts/x.md"), true, pattern);
		assert.equal(p("a/drafts/x.md"), false, pattern);
	}
	assert.equal(compileExcludes(["./notes/*.md"]).excludes("notes/x.md"), true);
});

// ---------------------------------------------------------------------------
// The publish decision
// ---------------------------------------------------------------------------

const SCOPE: PublishScope = {
	folderToPublish: "Docs",
	excludes: compileExcludes(["_drafts/"]).excludes,
	unreadable: new Set(["Docs/broken.md"]),
};
const status = (path: string, frontmatter?: Record<string, unknown>) => publishStatus(path, { frontmatter }, SCOPE);

test("a note whose properties cannot be read is held back, wherever it is", () => {
	assert.equal(status("Docs/broken.md"), "unreadable");
});

test("a note in the publish folder is published unless a pattern or its author says no", () => {
	assert.equal(status("Docs/a.md"), "published");
	assert.equal(status("Docs/_drafts/a.md"), "excluded");
	assert.equal(status("Docs/a.md", { "connie-publish": false }), "opted-out");
	for (const no of ["false", " False ", "no", "OFF"]) {
		assert.equal(status("Docs/a.md", { "connie-publish": no }), "opted-out", `the text "${no}"`);
	}
	for (const other of ["", null, "nothing"]) {
		assert.equal(status("Docs/a.md", { "connie-publish": other }), "published", `the value ${other}`);
	}
	assert.equal(status("Other/a.md"), "out-of-scope");
	assert.equal(status("Docs-old/a.md"), "out-of-scope");
});

test("connie-publish: true beats a pattern and the publish folder", () => {
	assert.equal(status("Docs/_drafts/a.md", { "connie-publish": true }), "published");
	assert.equal(status("Other/a.md", { "connie-publish": true }), "published");
	assert.equal(matchesExclusion("Docs/_drafts/a.md", SCOPE), true);
	assert.equal(matchesExclusion("Other/_drafts/a.md", SCOPE), false, "patterns only apply inside the folder");
});

test("drawings and the check report are never published, even when opted in", () => {
	const optIn = { "connie-publish": true };
	assert.equal(status("_confluence-check.md", optIn), "not-a-note");
	assert.equal(status("Docs/Sketch.excalidraw.md", optIn), "not-a-note");
	assert.equal(status("Docs/Sketch.md", { ...optIn, "excalidraw-plugin": "parsed" }), "not-a-note");
	assert.equal(status("Docs/About excalidraw.md"), "published");
});

test("a note that is meant to be a blog post is not published, unless something else holds it back already", () => {
	const post = { "connie-content-type": "blogpost" };
	assert.equal(status("Docs/a.md", post), "not-a-page");
	assert.equal(status("Other/a.md", { ...post, "connie-publish": true }), "not-a-page");
	assert.equal(status("Docs/_drafts/a.md", post), "excluded");
	assert.equal(status("Docs/a.md", { ...post, "connie-publish": false }), "opted-out");
	assert.equal(status("Other/a.md", post), "out-of-scope");
	for (const type of ["page", null]) assert.equal(status("Docs/a.md", { "connie-content-type": type }), "published");
});

test("a note Obsidian has not indexed is not decided either way", () => {
	assert.equal(publishStatus("Docs/a.md", null, SCOPE), "not-indexed");
});

// ---------------------------------------------------------------------------
// Exclusion list files (F3)
// ---------------------------------------------------------------------------

const patternsIn = (text: string, path = "list.yaml") => parseExcludeFile(text, path, parseYaml);

test("a YAML list file reads the top-level exclude: block", () => {
	const yaml = [
		"# not published",
		"version: 1",
		"exclude:",
		"  - '_templates/**'",
		'  - "**/*.canvas"',
		"  # a comment inside the block",
		"  - drafts/**   # trailing comment",
		"",
		"include:",
		"  - not-an-exclusion",
	].join("\n");
	for (const text of [yaml, yaml.replace(/\n/g, "\r\n")]) {
		assert.deepEqual(patternsIn(text), ["_templates/**", "**/*.canvas", "drafts/**"]);
	}
});

test("a YAML flow-style exclude list is read on one line", () => {
	assert.deepEqual(patternsIn("exclude: [\"a/**\", 'b']"), ["a/**", "b"]);
});

test("a YAML flow list may span lines, and a glob in it may contain brackets", () => {
	const yaml = ["exclude: [", "  '**/draft[0-9].md',  # numbered drafts", "  b/**", "]", "other: x"].join("\n");
	assert.deepEqual(patternsIn(yaml), ["**/draft[0-9].md", "b/**"]);
});

test("a YAML exclude may be a single string", () => {
	assert.deepEqual(patternsIn("exclude: '_drafts/**' # for now"), ["_drafts/**"]);
	assert.deepEqual(patternsIn("exclude: |\n  _drafts/**\n"), ["_drafts/**\n"]);
	assert.deepEqual(patternsIn("exclude: >\n  Old notes/\n"), ["Old notes/\n"]);
	assert.deepEqual(patternsIn("exclude: >\n  Old notes/"), ["Old notes/\n"], "no line end at the end of the file");
	assert.deepEqual(patternsIn("exclude: Old\u00a0notes/"), ["Old\u00a0notes/"], "a no-break space as it was typed");
	for (const pattern of ["drafts/", '"drafts/"']) assert.deepEqual(patternsIn(`exclude:\n  ${pattern}\n`), ["drafts/"]);
});

test("an empty YAML exclude list is a valid list", () => {
	for (const yaml of ["exclude: []", "exclude:", "exclude:\n  # nothing yet\nother: x"]) {
		assert.deepEqual(patternsIn(yaml), [], yaml);
	}
});

test("a pattern in a YAML list needs quotes only where YAML would read half of it", () => {
	const bare = "exclude:\r\n  - *.canvas\r\n  - **/x.md # all\r\n  - !keep/**\r\n  - 2024\r\n";
	assert.deepEqual(patternsIn(bare), ["*.canvas", "**/x.md", "!keep/**", "2024"]);
	assert.deepEqual(patternsIn("exclude: *.canvas # all"), ["*.canvas"]);
	assert.deepEqual(patternsIn("exclude: [\n  Mid '24/, # don't publish\n  a/\n]"), ["Mid '24/", "a/"]);
	assert.deepEqual(patternsIn("exclude:\n- 'Ann''s notes/'\n- \"#archive/\""), ["Ann's notes/", "#archive/"]);
	assert.deepEqual(patternsIn('exclude:\n- *C#/\n-\t*.canvas\t# x\n- "-old/"'), ["*C#/", "*.canvas", "-old/"]);
	const escaped = 'exclude:\n- "Caf\\xE9 notes/"\n- "Ann \\"old\\" notes/"';
	assert.deepEqual(patternsIn(escaped), ["Café notes/", 'Ann "old" notes/']);
});

test("YAML's own signs work in a list", () => {
	assert.deepEqual(patternsIn("shared: &shared a/\nexclude:\n  - *shared\n  - !!str b/\n  - *x/"), ["a/", "b/", "*x/"]);
	assert.deepEqual(patternsIn("shared: &shared\n  - a/\nexclude: *shared"), ["a/"]);
	assert.deepEqual(patternsIn("exclude:\n  - *\n  - Q & A/\n  - R&D/\n  - *D/"), ["*", "Q & A/", "R&D/", "*D/"]);
	for (const end of ["---", "---\n", "--- \n\n"]) assert.deepEqual(patternsIn(`---\nexclude:\n  - a/\n${end}`), ["a/"]);
});

test("a YAML file without a readable exclude list is refused, not read as empty", () => {
	for (const yaml of [
		"version: 1\nother:\n  - x",
		"- drafts/**",
		"",
		'exclude: ["a/**", b',
		"exclude:\n  drafts:\n    - a/**",
		"rules:\n  exclude:\n    - a/**",
	]) {
		assert.throws(() => patternsIn(yaml), Error, yaml);
	}
});

test("a YAML exclude list that breaks off is refused, because the notes in the rest would be published", () => {
	const isRefused = (yaml: string) => {
		try {
			return compileExcludes(patternsIn(yaml)).invalid.length > 0;
		} catch {
			return true;
		}
	};
	for (const yaml of [
		"exclude:\n  - a/\n-b/",
		"exclude:\n- a/\n-b/\n- c/",
		"exclude:\n- a/\nb/",
		"exclude: a/\n  - b/",
		"exclude: |\n  a/\n  b/",
		"exclude:\n  - path: a/",
		"exclude: [a/]\n- b/",
		"exclude: [\n  a/\n] b/",
		"exclude:\n  - a/\nother: x\nexclude:\n  - b/",
		"exclude:\n  -   path: a/",
		"exclude:\n  - [a/, b/]",
		"exclude:\n  - a/\n    b/",
		"exclude:\n  - 1.10",
		"exclude:\n  - #archive/\n  - a/",
		"exclude: [a/, Meeting\n  notes/]",
		"exclude: [a/, !keep/]",
		"exclude:\n  -a/",
		"exclude: # drafts\n  -a/",
		"exclude:\n  a/, b/",
		"exclude:\n  - drafts\n    private",
		"exclude:\n  - a/\n---\nexclude:\n  - b/",
		"exclude: [*.canvas, a/]",
		"exclude:\n  - @inbox/",
		'exclude: [\n  "a/"\n  "b/",\n  "c/"\n]',
		'exclude: ["a/", "b/"\nother: [x]',
		'exclude:\n  - "a/\n  - "b/"',
		'exclude:\n  - "a/",\n  - "b/",',
		...["Work\\_drafts", "Clients\\Private", "\\templates", "\\Private"].map((path) => `exclude:\n  - "${path}"`),
		"exclude: >\n  a/**\n  b/**\n",
		"exclude: >\n  a \n  b\n",
		"exclude:\n  - >\n    a\n    b\n",
		'"exclude":\n  -a/',
		"exclude: -a/",
		"exclude:\n  a/**, b/**",
	]) {
		assert.ok(isRefused(yaml), yaml);
	}
	assert.throws(() => patternsIn("exclude:\n  - @inbox/"), /reserved character @[^]*a pattern in quotes$/);
	assert.throws(() => patternsIn("exclude:\n  - #archive/"), /an empty entry/);
	assert.throws(() => patternsIn("exclude:\n  - a/\n   -b/"), /"a\/ -b\/"/);
});

test("a YAML exclude list ends at the next key", () => {
	for (const next of ["other: x", "other:", '"other": x', "a:b: x"]) {
		assert.deepEqual(patternsIn(`exclude:\n- a/\n- b/\n${next}`), ["a/", "b/"], next);
	}
});

test("a # in quotes belongs to the pattern, and a comment may follow a tab", () => {
	const lines = ['"Team #1/" # all of it', "'Team #2/'\t# too", "a/\t# b", "Ann's/ # and Bob's", "Mid '24/ # Bob's"];
	const patterns = ["Team #1/", "Team #2/", "a/", "Ann's/", "Mid '24/"];
	assert.deepEqual(patternsIn(lines.join("\n"), "list.txt"), patterns);
	const yaml = ["exclude:", ...lines.map((line) => `  - ${line}`)].join("\n");
	assert.deepEqual(patternsIn(yaml), patterns);
	assert.deepEqual(patternsIn("exclude: ['Team #1/',\"b #2\"] # c"), ["Team #1/", "b #2"]);
	assert.deepEqual(patternsIn('exclude: "Team #1/"'), ["Team #1/"]);
});

test("a plain-text list file is one pattern per line with # comments", () => {
	const lines = ["# drafts", "_drafts/**", "", "  *.canvas  ", "keep.md # keep this one out too", "C#/"];
	for (const end of ["\n", "\r\n", "\r"]) {
		assert.deepEqual(patternsIn(lines.join(end), "list.txt"), ["_drafts/**", "*.canvas", "keep.md", "C#/"]);
		assert.deepEqual(patternsIn(["exclude:", "  - a/", "  - b/"].join(end)), ["a/", "b/"]);
	}
});

test("a list in a note starts below the properties", () => {
	assert.deepEqual(patternsIn('---\nconnie-page-id: "1"\n---\n\na/\nb/', "list.md"), ["a/", "b/"]);
	for (const block of ["exclude:\n  - a/", '"exclude": a/', "Exclusions: [a/]", "a/", "- a/", "*.tmp", "2024"]) {
		assert.throws(
			() => patternsIn(`---\n${block}\n---\nb/`, "list.md"),
			/pattern on a line below the properties/,
			block,
		);
	}
	assert.throws(() => patternsIn("---\ntitle: Lists: old\n---\nb/", "list.md"), /Nested mappings .* at line 1/);
	for (const block of ["# nothing yet", "title: {{title}}", "exclude-from-graph: true", "excluded: true"]) {
		assert.deepEqual(patternsIn(`---\n${block}\n---\nb/`, "list.md"), ["b/"], block);
	}
});

test("a line of a note that Markdown reads as something else is refused as a pattern", () => {
	for (const line of [
		"* drafts/",
		"  *\u00a0drafts/",
		"[[drafts]]",
		"![[drafts]]",
		"`drafts/`",
		"```drafts/```",
		"1. `drafts/`",
		"2) [[drafts]]",
		"[drafts](drafts/)",
		"1. [drafts](drafts/)",
	]) {
		assert.throws(() => patternsIn(`a/\n${line}`, "list.md"), /in place of a pattern/, line);
	}
	assert.deepEqual(compileExcludes(patternsIn("> drafts/", "list.md")).invalid, ["> drafts/"]);
	assert.deepEqual(patternsIn('"* (copy).md"\n1. Inbox/\n*.tmp', "list.md"), ["* (copy).md", "1. Inbox/", "*.tmp"]);
	assert.deepEqual(patternsIn("a/\n\n--- \n```\nb/\n```", "list.md"), ["a/", "```", "b/", "```"]);
	assert.deepEqual(patternsIn("* (copy).md", "list.txt"), ["* (copy).md"]);
});

test("a file is read as YAML when its name says so", () => {
	const list = "exclude:\n  - drafts/";
	for (const path of ["x.yaml", "a/x.YML"]) assert.deepEqual(patternsIn(list, path), ["drafts/"], path);
	for (const path of ["x.txt", "yaml", "x.yaml.md"]) {
		assert.deepEqual(compileExcludes(patternsIn(list, path)).invalid, ["exclude:", "- drafts/"], path);
	}
});

test("a note that its author excludes gives its page up, and one that is held back keeps it", () => {
	const statuses = Object.keys(NOT_PUBLISHED_REASON) as PublishStatus[];
	assert.deepEqual(statuses.filter(isExcluded), ["opted-out", "excluded"]);
	assert.deepEqual(statuses.filter(isHeldBack), ["not-indexed", "unreadable", "out-of-scope", "not-a-page"]);
	assert.deepEqual([isExcluded("published"), isHeldBack("published")], [false, false]);
});

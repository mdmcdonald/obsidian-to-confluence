import { test } from "node:test";
import assert from "node:assert/strict";

import { startPlugin } from "./support/pluginHarness";

const kinds = (results: { diagnostics?: { kind: string; sourcePath: string }[] }) =>
	(results.diagnostics ?? []).map((d) => `${d.kind}: ${d.sourcePath}`);

test("two notes with the same connie-title are both published", async () => {
	const h = await startPlugin({
		"Docs/a.md": { frontmatter: { "connie-title": "Overview" }, body: "First" },
		"Docs/b.md": { frontmatter: { "connie-title": "Overview" }, body: "Second" },
		"Docs/c.md": "See [[a]]",
	});
	const results = await h.publish();
	assert.deepEqual(results.failedFiles, []);
	const [a, b] = results.renamedFiles.map((r) => r.renamedTitle);
	assert.match(h.dc.page(a).body, /First/);
	assert.match(h.dc.page(b).body, /Second/);
	assert.match(h.dc.page("c").body, new RegExp(`ri:content-title="${a.replace(/[()]/g, "\\$&")}"`));
	assert.equal(h.frontmatter("Docs/a.md")?.["connie-title"], "Overview", "the note keeps what its author wrote");
});

test("a folder with two landing notes is reported after a publish", async () => {
	const h = await startPlugin({ "Docs/A/index.md": "I", "Docs/A/README.md": "R", "Docs/b.md": "B" });
	assert.deepEqual(kinds(await h.publish()), ["landing-conflict: Docs/A/index.md"]);
});

test("a note saved on Windows gets its title from its heading, and loses the heading once", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": "# Radar basics\r\n\r\nText\r\n", "Docs/b.md": "B" },
		{ titleSource: "first-heading" },
	);
	await h.publish();
	assert.equal(h.dc.page("Radar basics").body, "<p>Text</p>");
	await h.configure({ removeRepeatedHeading: false });
	await h.publish();
	assert.equal(h.dc.page("Radar basics").body, "<h1>Radar basics</h1><p>Text</p>");
});

test("maths follows the LaTeX setting", async () => {
	for (const [latexRendering, shown] of [
		["appfire", /ac:name="mathinline"/],
		["fallback", /<code>x\^2<\/code>/],
	] as const) {
		const h = await startPlugin({ "Docs/a.md": "so $x^2$", "Docs/b.md": "B" }, { latexRendering });
		await h.publish();
		assert.match(h.dc.page("a").body, shown);
	}
});

test("a heading that repeats the title goes, though the title had to be made unique", async () => {
	const h = await startPlugin(
		{ "Docs/x/a.md": "# Overview\n\nOne", "Docs/y/b.md": "# Overview\n\nTwo" },
		{ titleSource: "first-heading" },
	);
	const results = await h.publish();
	for (const { renamedTitle } of results.renamedFiles) assert.doesNotMatch(h.dc.page(renamedTitle).body, /<h1>/);
	assert.equal(results.renamedFiles.length, 2);
});

test("text between two horizontal rules at the top of a note is published", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": { frontmatter: { id: 1 }, body: "---\nBetween the rules\n\n---\n\nAfter\n" }, "Docs/b.md": "B" },
		{ panelProperties: [] },
	);
	await h.publish();
	assert.match(h.dc.page("a").body, /Between the rules/);
	assert.match(h.dc.page("a").body, /After/);
});

test("links in frontmatter are only checked when the panel shows them", async () => {
	const notes = { "Docs/a.md": { frontmatter: { parent: "[[Ghost]]", note: "[x](gone.md)" } }, "Docs/b.md": "B" };
	const shown = await startPlugin(notes);
	assert.deepEqual(kinds(await shown.publish()), ["target-not-in-vault: Docs/a.md"]);
	const hidden = await startPlugin(notes, { panelProperties: [] });
	assert.deepEqual(kinds(await hidden.publish()), []);
});

test("a publish of one note from an empty folder says what is wrong", async () => {
	const h = await startPlugin({ "Docs/a.md": { frontmatter: { "connie-publish": false } } });
	const { failedFiles } = await h.publish("Docs/a.md");
	assert.match(failedFiles[0].reason, /connie-publish: false/);
});

test("exclusion patterns leave out notes, and not a file that a published note links to", async () => {
	const h = await startPlugin(
		{
			"Docs/a.md": "Run [the script](scripts/run.py). See [[notes]] and [[mine]].",
			"Docs/scripts/run.py": "print()",
			"Docs/scripts/notes.md": "How the scripts work",
			"Docs/mine.md": { frontmatter: { "connie-publish": false } },
		},
		{ excludeGlobs: ["scripts/"], attachLinkedFiles: true },
	);
	const { diagnostics } = await h.publish();
	assert.deepEqual(
		h.dc.page("a").attachments.map(({ title }) => title),
		["run.py"],
	);
	assert.deepEqual(
		diagnostics?.map(({ kind, subject }) => [kind, subject]),
		[
			["target-excluded", "notes"],
			["target-excluded", "mine"],
		],
	);
	assert.deepEqual(h.dc.titles(), ["Home", "a"]);
});

test("an image in a callout is uploaded and shown there, whatever its name", async () => {
	const h = await startPlugin({
		"Docs/a.md": "> [!note] Plan\n> before ![[my plan (1).svg|300]] after\n\n![](img/my%20plan%20(1).svg)",
		"Docs/b.md": "B",
		"Docs/img/my plan (1).svg": `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"></svg>`,
	});
	const results = await h.publish();
	assert.deepEqual([results.failedFiles, kinds(results)], [[], []]);
	const { body } = h.dc.page("a");
	const image = (width: number) =>
		`<ac:image ac:width="${width}"><ri:attachment ri:filename="hash-my plan (1).svg" /></ac:image>`;
	assert.equal(
		body.replace(/[0-9a-f]{32}/g, "hash"),
		`<ac:structured-macro ac:name="note"><ac:parameter ac:name="title">Plan</ac:parameter><ac:rich-text-body>` +
			`<p>before ${image(300)} after</p></ac:rich-text-body></ac:structured-macro><p>${image(40)}</p>`,
	);
});

test("what a page loses is reported by a dry run and by a publish", async () => {
	const h = await startPlugin({
		"Docs/a.md": "![[b]] [[b#Gone]] ![[gone.png]]",
		"Docs/b.md": "# There\n\nB",
	});
	const problems = (report: { diagnostics?: { kind: string; subject: string }[] }) =>
		(report.diagnostics ?? []).map(({ kind, subject }) => `${kind}: ${subject}`).sort();
	const expected = ["embed-not-supported: b", "heading-not-found: Gone", "image-not-found: gone.png"];
	assert.deepEqual(problems(await h.dryRun()), expected);
	assert.deepEqual(problems(await h.publish()), expected);
});

test("a dry run names the note that would replace the parent page, and the notes that cannot be converted", async () => {
	const h = await startPlugin(
		{ "Docs/README.md": "Start", "Docs/a.md": "A" },
		{ publishRootLanding: true, titleSource: "filename" },
	);
	h.unreadable.add("Docs/a.md");
	const { report, diagnostics } = await h.dryRun();
	assert.match(report, /`Docs\/README\.md` replaces the text of the parent page/);
	assert.deepEqual(
		diagnostics.map(({ kind, sourcePath }) => [kind, sourcePath]),
		[["not-converted", "Docs/a.md"]],
	);
	assert.match(diagnostics[0].subject, /^EACCES/);
});

test("the two property lists are enough for a vault with names of its own", async () => {
	const h = await startPlugin(
		{
			"Docs/Pancakes.md": {
				frontmatter: {
					kind: "Recipe",
					Zubereitung: "30 min",
					uses: ["[[Flour]]", "Eggs", "https://example.com/milk"],
					"well-known": true,
					tags: ["breakfast"],
				},
			},
			"Docs/Flour.md": { frontmatter: { kind: "ingredient", aisle: "3-B" } },
			"Docs/b.md": "B",
		},
		{
			panelProperties: ["kind: What it is", "Zubereitung", "well-known", "uses", "aisle", "<uses: Used in"],
			labelProperties: ["kind: is-", "aisle: aisle-"],
		},
	);
	assert.deepEqual((await h.publish()).failedFiles, []);
	const rows = (title: string) =>
		[...h.dc.page(title).body.matchAll(/<tr><th><p>(.*?)<\/p><\/th><td><p>(.*?)<\/p><\/td><\/tr>/g)].map((row) =>
			row.slice(1),
		);
	const link = (title: string) =>
		`<ac:link><ri:page ri:content-title="${title}" /><ac:plain-text-link-body><![CDATA[${title}]]></ac:plain-text-link-body></ac:link>`;
	assert.deepEqual(rows("Pancakes"), [
		["What it is", "Recipe"],
		["Zubereitung", "30 min"],
		["Well known", "true"],
		["Uses", `${link("Flour")}, Eggs, <a href="https://example.com/milk">https://example.com/milk</a>`],
	]);
	assert.deepEqual(rows("Flour"), [
		["What it is", "ingredient"],
		["Aisle", "3-B"],
		["Used in", link("Pancakes")],
	]);
	assert.deepEqual([...h.dc.page("Pancakes").labels], ["is-recipe"]);
	assert.deepEqual([...h.dc.page("Flour").labels].sort(), ["aisle-3-b", "is-ingredient"]);
});

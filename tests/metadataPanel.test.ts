import { test } from "node:test";
import assert from "node:assert/strict";

import { LinkResolver, type VaultLinks } from "../src/linkResolver";
import { MetadataPanels, readableValue } from "../src/metadataPanel";
import { DEFAULT_PANEL_PROPERTIES, parsePropertyLines } from "../src/propertyLists";
import { PublishIndex } from "../src/publishIndex";
import { DEFAULT_SETTINGS } from "../src/settings";

type Frontmatter = Record<string, unknown>;

/**
 * The panel of the first note, as "Label: value → page#anchor", and what was reported.
 * A note in "drafts/" is in the vault, but not published.
 */
function panelOf(notes: Record<string, Frontmatter>, properties = DEFAULT_PANEL_PROPERTIES) {
	const all = Object.keys(notes);
	const paths = all.filter((path) => !path.startsWith("drafts/"));
	const basename = (path: string) => (path.split("/").pop() ?? "").replace(/\.md$/, "");
	const index = new PublishIndex(
		paths.map((path) => ({ path, basename: basename(path), frontmatter: notes[path], body: "" })),
		DEFAULT_SETTINGS,
	);
	const vault: VaultLinks = {
		targetOf: (link) => all.find((path) => basename(path) === link || path === link || path === `${link}.md`),
		kindOf: () => undefined,
		isExcluded: () => false,
		headingsOf: () => undefined,
	};
	const linksOn = (path: string) =>
		new LinkResolver(path, index, vault, { ...DEFAULT_SETTINGS, attachLinkedFiles: true });
	const panels = new MetadataPanels(index, parsePropertyLines(properties));
	for (const path of paths) panels.addNote(path, notes[path], linksOn(path));

	const reports: string[] = [];
	const fields = panels.panelFor(paths[0], notes[paths[0]], linksOn(paths[0]), (kind, target) =>
		reports.push(`${kind}: ${target}`),
	);
	const rows = fields.map(({ label, values }) => {
		const cells = values.map(({ text, link, url }) => {
			if (link?.kind === "attachment") return `${text} → file ${link.filename}`;
			if (link) return `${text} → ${link.title}${link.anchor ? `#${link.anchor}` : ""}`;
			return url === undefined ? text : `${text} → ${url}`;
		});
		return `${label}: ${cells.join("; ")}`;
	});
	return { rows, reports };
}

test("the rows follow the list, with its names or readable ones", () => {
	const note = {
		"due-date": "2026-12-24",
		Status: "open",
		owner: "Kim",
		cost: 5,
		done: false,
		nested: { a: 1 },
		empty: [],
	};
	const properties = ["owner: Written by", "due-date", "status", "cost", "done", "nested", "empty", "missing"];
	assert.deepEqual(panelOf({ "r/a.md": note }, properties).rows, [
		"Written by: Kim",
		"Due date: 2026-12-24",
		"Cost: 5",
		"Done: false",
	]);
	assert.deepEqual(panelOf({ "r/a.md": note }, []).rows, []);
});

test("the default list shows what the panel has always shown", () => {
	const { rows } = panelOf({
		"r/a.md": {
			subject: ["topic:signal-processing", "topic:risk--reward"],
			status: "in_review",
			id: "kb:Radar-Overview",
			type: ["concept", "hub"],
			"is-part-of": "Handbook",
		},
	});
	assert.deepEqual(rows, [
		"Type: concept; hub",
		"ID: Radar Overview",
		"Status: in review",
		"Subject: signal processing; risk reward",
		"Part of: Handbook",
	]);
});

test("properties with the same row name stand in for each other", () => {
	const type = (note: Frontmatter) => panelOf({ "r/a.md": note }).rows;
	assert.deepEqual(type({ type: "hub", document_type: "report" }), ["Type: hub"]);
	assert.deepEqual(type({ type: [], document_type: "report" }), ["Type: report"]);
});

test("only ids and terms are made readable", () => {
	for (const [value, shown] of [
		["topic:machine-learning", "machine learning"],
		["kb:Machine Learning", "Machine Learning"],
		["cross-cutting:home-page", "home page"],
		["in-progress", "in progress"],
		["état_général", "état général"],
		["REQ-012", "REQ-012"],
		["Read-Only Copy", "Read-Only Copy"],
		["iso-9001", "iso-9001"],
		["2026-12-24", "2026-12-24"],
		["12:30", "12:30"],
		["Radar: an overview", "Radar: an overview"],
		["doi:10.1000/xyz-12", "doi:10.1000/xyz-12"],
		["obsidian://open?vault=a-b", "obsidian://open?vault=a-b"],
		["C:\\Users", "C:\\Users"],
	]) {
		assert.equal(readableValue(value), shown);
	}
});

test("a web address is a link to it", () => {
	const { rows } = panelOf({ "r/a.md": { source: ["https://example.com/a-b_c", "see https://example.com"] } }, [
		"source",
	]);
	assert.deepEqual(rows, ["Source: https://example.com/a-b_c → https://example.com/a-b_c; see https://example.com"]);
});

test("a value of any property links by file name, then by id", () => {
	const { rows, reports } = panelOf(
		{
			"r/a.md": {
				uses: ["[[Antenna#Gain|the antenna]]", "Receiver", "kb:Tx", "[[Antenna#^block]]", "[[data.csv]]"],
				see: ["ISO-9001", "C# guide", "kb:Unknown"],
			},
			"r/Antenna.md": {},
			"r/Receiver.md": {},
			"r/transmitter.md": { id: "kb:Tx" },
			"drafts/data.csv": {},
		},
		["uses", "see"],
	);
	assert.deepEqual(rows, [
		"Uses: the antenna → Antenna#Gain; Receiver → Receiver; transmitter → transmitter; Antenna → Antenna; data.csv → file data.csv",
		"See: ISO-9001; C# guide; Unknown",
	]);
	assert.deepEqual(reports, [], "a bare value need not be a note");
});

test("a value that could be something else than one published note is not a link", () => {
	const { rows, reports } = panelOf(
		{
			"r/a.md": {
				id: "a-id",
				see: ["2024", "7", "Setup", "twice", "input/output", "a", "a-id", "[[a]]", "[[#Notes]]"],
			},
			"r/2024.md": { id: 7 },
			"r/x/Setup.md": { id: "twice" },
			"r/y/Setup.md": { id: "twice" },
			"r/output.md": {},
		},
		["see"],
	);
	assert.deepEqual(rows, ["See: 2024; 7; Setup; twice; input/output; a; a id; a; Notes"]);
	assert.deepEqual(reports, []);
});

test("a note that is named by its id is shown by its title, without what made that unique", () => {
	const { rows } = panelOf(
		{ "r/a.md": { about: "topic:setup" }, "r/x/Setup.md": { id: "topic:setup" }, "r/y/Setup.md": {} },
		["about"],
	);
	assert.match(rows[0], /^About: Setup → Setup \([0-9a-f]{6}\)$/);
});

test("a note's own id is not a link, though another note has that name", () => {
	const { rows } = panelOf({ "r/a.md": { id: "REQ-012" }, "r/req-012.md": {} });
	assert.deepEqual(rows, ["ID: REQ-012"]);
});

test("a note's own id is not a link when another note has the same id", () => {
	const notes = { "r/a.md": { id: "plan" }, "r/b.md": { id: "plan" }, "r/plan.md": {} };
	assert.deepEqual(panelOf(notes, ["id: ID"]).rows, ["ID: plan"]);
});

test("a [[link]] can name a note by its id", () => {
	const notes = {
		"r/a.md": { related: ["[[kb:sonar]]", "[[kb:sonar#Range|how far]]", "[[kb:radar]]"], id: "kb:radar" },
		"r/Sonar basics.md": { id: "kb:sonar" },
	};
	assert.deepEqual(panelOf(notes, ["related"]), {
		rows: ["Related: Sonar basics → Sonar basics; how far → Sonar basics#Range; a"],
		reports: [],
	});
});

test("a listed property that every object has is not taken for one of the note", () => {
	const inherited = ["constructor", "toString", "<valueOf"];
	assert.deepEqual(panelOf({ "r/a.md": {}, "r/b.md": {} }, inherited).rows, []);
	assert.deepEqual(panelOf({ "r/a.md": { constructor: "Kim" } }, inherited).rows, ["Constructor: Kim"]);
});

test("a name leads to the published note when Obsidian would open a draft", () => {
	const notes = { "drafts/Plan.md": {}, "r/a.md": { see: "Plan" }, "r/Plan.md": {} };
	const { rows, reports } = panelOf(notes, ["see"]);
	assert.deepEqual(rows, ["See: Plan → Plan"]);
	assert.deepEqual(reports, []);
});

test("a [[link]] that leads nowhere is reported and shown by its text", () => {
	const { rows, reports } = panelOf({ "r/a.md": { parent: ["[[ghost-note]]", "[[Gone|the old one]]"] } });
	assert.deepEqual(rows, ["Parent: ghost-note; the old one"]);
	assert.deepEqual(reports, ["target-not-in-vault: ghost-note", "target-not-in-vault: Gone"]);
});

test("a note lists the notes that name it, by file name or id", () => {
	const notes = {
		"r/a.md": { id: "kb:A", parent: "a" },
		"r/z.md": { parent: "[[a]]", uses: "a" },
		"r/b.md": { parent: ["kb:A", "a"] },
		"r/c.md": { parent: "kb:Other" },
	};
	const { rows, reports } = panelOf(notes, ["id: ID", "parent", "<parent: Parts", "<uses"]);
	assert.deepEqual(rows, ["ID: A", "Parent: a", "Parts: b → b; z → z", "Linked from (Uses): z → z"]);
	assert.deepEqual(reports, []);
});

test("a folder page lists its parts by the folder's title", () => {
	const { rows } = panelOf({
		"r/radar/index.md": { id: "kb:Radar" },
		"r/radar/Antenna.md": { parent: "kb:Radar" },
		"r/x.md": {},
	});
	assert.deepEqual(rows, ["ID: Radar", "Decomposed into: Antenna → Antenna"]);
});

test("a note without anything to show has no panel", () => {
	assert.deepEqual(panelOf({ "r/a.md": { tags: ["x"], parent: [] } }).rows, []);
});

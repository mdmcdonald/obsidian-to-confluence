import { test } from "node:test";
import assert from "node:assert/strict";

import { LinkResolver, type VaultLinks } from "../src/linkResolver";
import { Relationships, humaniseTerm } from "../src/metadataPanel";
import { PublishIndex } from "../src/publishIndex";
import { DEFAULT_SETTINGS } from "../src/settings";

type Frontmatter = Record<string, unknown>;

/** The panel of the first note, as "Label: value → page#anchor", and what was reported. */
function panelOf(notes: Record<string, Frontmatter>) {
	const paths = Object.keys(notes);
	const basename = (path: string) => (path.split("/").pop() ?? "").replace(/\.md$/, "");
	const index = new PublishIndex(
		paths.map((path) => ({ path, basename: basename(path), frontmatter: notes[path], body: "" })),
		DEFAULT_SETTINGS,
	);
	const vault: VaultLinks = {
		targetOf: (link) => paths.find((path) => basename(path) === link),
		kindOf: () => undefined,
		isHeldBack: () => false,
		headingsOf: () => undefined,
	};
	const linksOn = (path: string) => new LinkResolver(path, index, vault, DEFAULT_SETTINGS);
	const relationships = new Relationships(index);
	for (const path of paths) relationships.addNote(path, notes[path], linksOn(path));

	const reports: string[] = [];
	const fields = relationships.panelFor(paths[0], notes[paths[0]], linksOn(paths[0]), (kind, target) =>
		reports.push(`${kind}: ${target}`),
	);
	const rows = fields.map(({ label, values }) => {
		const cells = values.map(({ text, link }) =>
			link ? `${text} → ${link.title}${link.anchor ? `#${link.anchor}` : ""}` : text,
		);
		return `${label}: ${cells.join("; ")}`;
	});
	return { rows, reports };
}

test("terms are shown as readable text, in a fixed order", () => {
	const { rows } = panelOf({
		"r/a.md": {
			subject: ["tax:signal-processing", "tax:risk--reward"],
			status: "in_review",
			id: "se:Radar-Overview",
			type: ["concept", "hub"],
		},
	});
	assert.deepEqual(rows, [
		"Type: concept; hub",
		"ID: Radar Overview",
		"Status: in review",
		"Subject: signal processing; risk reward",
	]);
	assert.equal(humaniseTerm("https://example.com/a-b_c"), "https://example.com/a-b_c");
	assert.equal(humaniseTerm("Radar: an overview"), "Radar: an overview");
});

test("a term that is a link is shown by its text", () => {
	const { rows } = panelOf({ "r/a.md": { domain: ["[[signal-processing]]", "[[x|Radar]]"] } });
	assert.deepEqual(rows, ["Domain: signal processing; Radar"]);
});

test("a relationship links by file name, then by graph id", () => {
	const { rows, reports } = panelOf({
		"r/a.md": {
			requires: ["[[Antenna#Gain|the antenna]]", "Receiver", "se:Tx", "[[Antenna#^block]]"],
			references: ["DO-178C", "C# guide"],
		},
		"r/Antenna.md": {},
		"r/Receiver.md": {},
		"r/transmitter.md": { id: "se:Tx" },
	});
	assert.deepEqual(rows, [
		"Requires: the antenna → Antenna#Gain; Receiver → Receiver; transmitter → transmitter; Antenna → Antenna",
		"References: DO 178C; C# guide",
	]);
	assert.deepEqual(reports, [], "a bare value need not be a note");
});

test("a [[link]] in a relationship that leads nowhere is reported and shown without brackets", () => {
	const { rows, reports } = panelOf({ "r/a.md": { parent: ["[[Ghost-note]]", "[[Gone|the old one]]"] } });
	assert.deepEqual(rows, ["Parent: Ghost note; the old one"]);
	assert.deepEqual(reports, ["target-not-in-vault: Ghost-note", "target-not-in-vault: Gone"]);
});

test("a parent lists the notes that name it, by file name or graph id", () => {
	const { rows, reports } = panelOf({
		"r/a.md": { id: "se:A", parent: "a" },
		"r/z.md": { parent: "[[a]]" },
		"r/b.md": { parent: ["se:A", "a"] },
		"r/c.md": { parent: "se:Other" },
	});
	assert.deepEqual(rows, ["ID: A", "Parent: a → a", "Decomposed into: b → b; z → z"]);
	assert.deepEqual(reports, []);
});

test("a folder page lists its parts by the folder's title", () => {
	const { rows } = panelOf({
		"r/radar/index.md": { id: "se:Radar" },
		"r/radar/Antenna.md": { parent: "se:Radar" },
		"r/x.md": {},
	});
	assert.deepEqual(rows, ["ID: Radar", "Decomposed into: Antenna → Antenna"]);
});

test("a note without anything to show has no panel", () => {
	assert.deepEqual(panelOf({ "r/a.md": { tags: ["x"], parent: [] } }).rows, []);
});

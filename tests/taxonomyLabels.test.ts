import { test } from "node:test";
import assert from "node:assert/strict";

import { parsePropertyLines } from "../src/propertyLists";
import { derivePageLabels, MAX_LABEL_LENGTH, slugifyLabel, vocabularyOf } from "../src/taxonomyLabels";
import { problemsOf, startPlugin } from "./support/pluginHarness";

// ---------------------------------------------------------------------------
// slugifyLabel
// ---------------------------------------------------------------------------

test("slugifyLabel: spaces become hyphens, lowercased", () => {
	assert.equal(slugifyLabel("Machine Learning"), "machine-learning");
});

test("slugifyLabel: punctuation runs collapse to one hyphen ('&' dropped)", () => {
	assert.equal(slugifyLabel("Risk & Compliance"), "risk-compliance");
	assert.equal(slugifyLabel("A / B / C"), "a-b-c");
});

test("slugifyLabel: strips a leading namespace prefix", () => {
	assert.equal(slugifyLabel("taxonomy:ai-ethics"), "ai-ethics");
	assert.equal(slugifyLabel("kb:Machine Learning"), "machine-learning");
	assert.equal(slugifyLabel("Radar: an overview"), "radar-an-overview");
});

test("slugifyLabel: already-slug and surrounding noise", () => {
	assert.equal(slugifyLabel("  already-slugged  "), "already-slugged");
	assert.equal(slugifyLabel('"Quoted Term"'), "quoted-term");
	assert.equal(slugifyLabel("machine_learning"), "machine-learning");
});

test("slugifyLabel: preserves unicode letters/digits", () => {
	assert.equal(slugifyLabel("Café Ops"), "café-ops");
	assert.equal(slugifyLabel("机器学习"), "机器学习");
});

test("slugifyLabel: empty / nullish / pure-punctuation → ''", () => {
	assert.equal(slugifyLabel(""), "");
	assert.equal(slugifyLabel(null), "");
	assert.equal(slugifyLabel(undefined), "");
	assert.equal(slugifyLabel("---"), "");
	assert.equal(slugifyLabel("&&&"), "");
});

test("a label is capped at 255 characters without a trailing hyphen", () => {
	const slug = slugifyLabel("a".repeat(300));
	assert.equal(slug.length, MAX_LABEL_LENGTH);
	const spaced = slugifyLabel(`${"a".repeat(MAX_LABEL_LENGTH - 1)} b`);
	assert.equal(spaced.endsWith("-"), false);
});

// ---------------------------------------------------------------------------
// derivePageLabels
// ---------------------------------------------------------------------------

function derive(frontmatter: Record<string, unknown>, properties: string[], vocabulary?: string[]) {
	return derivePageLabels(frontmatter, parsePropertyLines(properties), new Set(vocabulary));
}
const labelsOf = (...args: Parameters<typeof derive>) => derive(...args).labels;

test("labels come from the listed properties, each value on its own", () => {
	const note = {
		type: ["Concept", "Hub"],
		area: "Radar",
		"main topic": ["Machine Learning", "R&D"],
		tags: ["ISO-9001"],
	};
	assert.deepEqual(labelsOf(note, ["tags", "main topic", "type"]), [
		"iso-9001",
		"machine-learning",
		"r-d",
		"concept",
		"hub",
	]);
	assert.deepEqual(labelsOf(note, ["area", "Type", "missing"]), ["radar"]);
	assert.deepEqual(labelsOf(note, []), []);
});

test("a single value counts as a list of one, and an empty one as none", () => {
	const properties = ["tags", "subject", "type"];
	assert.deepEqual(labelsOf({ tags: "solo", subject: "Data Mesh", type: null }, properties), ["solo", "data-mesh"]);
	assert.deepEqual(labelsOf({ tags: ["", "&&&", null] }, properties), []);
	assert.deepEqual(labelsOf({}, properties), []);
});

test("a value that is a link counts as its text", () => {
	const note = { area: ["[[Signal processing]]", "[[Topics/Radar#Gain]]", "[[x|Data Mesh]]"] };
	assert.deepEqual(labelsOf(note, ["area"]), ["signal-processing", "radar", "data-mesh"]);
});

test("a listed property that every object has gives no label", () => {
	assert.deepEqual(derivePageLabels({}, parsePropertyLines(["constructor", "toString"]), new Set()).labels, []);
});

test("equal labels appear once", () => {
	assert.deepEqual(labelsOf({ tags: ["ai"], subject: ["AI", "Ai", "A.I."] }, ["tags", "subject"]), ["ai", "a-i"]);
});

test("the text after the colon goes in front, in a form that Confluence accepts", () => {
	const note = { tags: ["hub"], type: "hub" };
	assert.deepEqual(labelsOf(note, ["tags", "type: type-"]), ["hub", "type-hub"]);
	assert.deepEqual(labelsOf(note, ["tags: t_", "type: Type: "]), ["t_hub", "type-hub"]);
});

test("a line about the notes that name this one gives no labels", () => {
	assert.deepEqual(labelsOf({ parent: "Radar" }, ["<parent"]), []);
});

test("tags outside the vocabulary are dropped and reported, and other values are not checked", () => {
	const note = { tags: ["radar", "ad hoc", "hub"], type: "Report", status: "ad hoc" };
	assert.deepEqual(derive(note, ["tags", "type"], ["radar", "hub"]), {
		labels: ["radar", "hub", "report"],
		dropped: ["ad-hoc"],
	});
	assert.deepEqual(derive(note, ["tags", "status"], ["radar", "hub"]).dropped, [], "it is a label after all");
});

test("the vocabulary can list a tag with or without the text in front", () => {
	assert.deepEqual(labelsOf({ tags: ["hub", "x"] }, ["tags: t-"], ["hub"]), ["t-hub"]);
	assert.deepEqual(labelsOf({ tags: ["hub", "x"] }, ["tags: t-"], ["t-hub"]), ["t-hub"]);
});

// ---------------------------------------------------------------------------
// vocabularyOf
// ---------------------------------------------------------------------------

test("every value in a list of the vocabulary file is a term, and nothing else is", () => {
	const yaml = {
		description: "Which tags are allowed",
		rules: { layers: "uppercase" },
		subjects: ["Radar Systems", "ISO-9001", 2026, null, ""],
		types: [{ name: "reference", description: "Something to look up", aliases: ["lookup"] }],
		groups: { inner: ["alpha", ["beta"]] },
	};
	assert.deepEqual(
		[...vocabularyOf(yaml)],
		["radar-systems", "iso-9001", "2026", "reference", "lookup", "alpha", "beta"],
	);
	assert.deepEqual([...vocabularyOf(["Radar"])], ["radar"]);
	for (const empty of [null, undefined, "radar", {}]) assert.equal(vocabularyOf(empty).size, 0);
});

test("only the terms in the label vocabulary become labels", async () => {
	const h = await startPlugin(
		{ "Docs/a.md": { frontmatter: { tags: ["radar", "ad hoc"] } }, "vocabulary.yaml": 'allowed: ["Radar", "lidar"]' },
		{ labelAllowlistFile: "vocabulary.yaml" },
	);
	await h.publish();
	assert.deepEqual([...h.dc.page("a").labels], ["radar"]);
});

test("a vocabulary file that is missing or has no terms is reported, and labels are not filtered", async () => {
	for (const vocabulary of [undefined, "radar\nlidar\n"]) {
		const h = await startPlugin(
			{ "Docs/a.md": { frontmatter: { tags: ["ad hoc"] } } },
			{ labelAllowlistFile: "vocabulary.txt" },
		);
		if (vocabulary !== undefined) h.write("vocabulary.txt", vocabulary);
		assert.deepEqual(problemsOf(await h.publish()), ["setting-unusable: (settings)"]);
		assert.deepEqual([...h.dc.page("a").labels], ["ad-hoc"]);
	}
});

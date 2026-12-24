import { test } from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_SETTINGS } from "../src/settings";
import {
	derivePageLabels,
	MAX_LABEL_LENGTH,
	slugifyLabel,
	vocabularyOf,
	type LabelPolicy,
} from "../src/taxonomyLabels";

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

test("slugifyLabel normalises the terms the knowledge corpus actually uses", () => {
	assert.equal(slugifyLabel("DO-178C"), "do-178c");
	assert.equal(slugifyLabel("L3"), "l3");
	assert.equal(slugifyLabel("Risk & Compliance"), "risk-compliance");
	// A namespace prefix is a taxonomy convention, not part of the label.
	assert.equal(slugifyLabel("topic:Radar Systems"), "radar-systems");
	// Unicode letters and digits survive.
	assert.equal(slugifyLabel("Systèmes Radar"), "systèmes-radar");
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

function derive(frontmatter: Record<string, unknown>, policy: Partial<LabelPolicy> = {}, vocabulary?: string[]) {
	return derivePageLabels(
		frontmatter,
		{ ...DEFAULT_SETTINGS, mapTaxonomyToLabels: true, ...policy },
		new Set(vocabulary),
	);
}
const labelsOf = (...args: Parameters<typeof derive>) => derive(...args).labels;

test("labels come from the chosen fields, tags first, each value on its own", () => {
	const note = { type: ["Concept", "Hub"], domain: "Radar", subject: ["Machine Learning", "R&D"], tags: ["DO-178C"] };
	assert.deepEqual(labelsOf(note), ["do-178c", "machine-learning", "r-d", "concept", "hub"]);
	assert.deepEqual(labelsOf(note, { labelSources: { ...DEFAULT_SETTINGS.labelSources, type: false, domain: true } }), [
		"do-178c",
		"machine-learning",
		"r-d",
		"radar",
	]);
});

test("a single value counts as a list of one, and an empty one as none", () => {
	assert.deepEqual(labelsOf({ tags: "solo", subject: "Data Mesh", type: null }), ["solo", "data-mesh"]);
	assert.deepEqual(labelsOf({ tags: ["", "&&&", null] }), []);
	assert.deepEqual(labelsOf({}), []);
});

test("type falls back to document_type", () => {
	assert.deepEqual(labelsOf({ document_type: "Decision Record" }), ["decision-record"]);
	assert.deepEqual(labelsOf({ document_type: "Hub Page" }, { labelPrefixes: { type: "type-" } }), ["type-hub-page"]);
});

test("equal labels appear once", () => {
	assert.deepEqual(labelsOf({ tags: ["ai"], subject: ["AI", "Ai", "A.I."] }), ["ai", "a-i"]);
});

test("without the taxonomy mapping only tags become labels", () => {
	const note = { tags: ["a"], subject: "b", type: "c" };
	assert.deepEqual(labelsOf(note, { mapTaxonomyToLabels: false }), ["a"]);
	const labelSources = { ...DEFAULT_SETTINGS.labelSources, tags: false };
	assert.deepEqual(labelsOf(note, { mapTaxonomyToLabels: false, labelSources }), []);
});

test("a prefix keeps a field's labels apart from tags, which never take one", () => {
	const labelPrefixes = { type: "type-", tags: "tag-" };
	assert.deepEqual(labelsOf({ tags: ["hub"], type: "hub", subject: "radar" }, { labelPrefixes }), [
		"hub",
		"radar",
		"type-hub",
	]);
});

test("terms outside the vocabulary are dropped and reported", () => {
	assert.deepEqual(derive({ tags: ["radar", "ad hoc", "hub"] }, {}, ["radar", "hub"]), {
		labels: ["radar", "hub"],
		dropped: ["ad-hoc"],
	});
});

test("the vocabulary can list a term with or without its prefix", () => {
	const policy = { labelPrefixes: { type: "type-" } };
	assert.deepEqual(labelsOf({ type: "hub" }, policy, ["hub"]), ["type-hub"]);
	assert.deepEqual(labelsOf({ type: "hub" }, policy, ["type-hub"]), ["type-hub"]);
	assert.deepEqual(derive({ type: "other" }, policy, ["hub"]).dropped, ["type-other"]);
	// A tag has no prefix to leave out.
	assert.deepEqual(derive({ tags: ["type-hub"] }, policy, ["hub"]).dropped, ["type-hub"]);
});

test("the limit keeps the first labels", () => {
	const note = { tags: ["a", "b"], subject: "c" };
	assert.deepEqual(labelsOf(note, { labelMaxPerPage: 2 }), ["a", "b"]);
	assert.deepEqual(labelsOf(note, { labelMaxPerPage: 10 }), ["a", "b", "c"]);
});

// ---------------------------------------------------------------------------
// vocabularyOf
// ---------------------------------------------------------------------------

test("every value in a list of the vocabulary file is a term, and nothing else is", () => {
	const yaml = {
		description: "Which tags are allowed",
		rules: { layers: "uppercase" },
		subjects: ["Radar Systems", "DO-178C", 2026, null, ""],
		types: [{ name: "reference", description: "Something to look up", aliases: ["lookup"] }],
		groups: { inner: ["alpha", ["beta"]] },
	};
	assert.deepEqual(
		[...vocabularyOf(yaml)],
		["radar-systems", "do-178c", "2026", "reference", "lookup", "alpha", "beta"],
	);
	assert.deepEqual([...vocabularyOf(["Radar"])], ["radar"]);
	for (const empty of [null, undefined, "radar", {}]) assert.equal(vocabularyOf(empty).size, 0);
});

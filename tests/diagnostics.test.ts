import { test } from "node:test";
import assert from "node:assert/strict";

import {
	DIAGNOSTICS,
	DIAGNOSTIC_KINDS,
	makeDiagnostic,
	rankPagesByDiagnostics,
	summariseDiagnostics,
} from "../src/linkDiagnostics";
import {
	preprocessMarkdownLinks,
	preprocessWikilinks,
	type LinkDestination,
	type PageLinks,
	type ReportLink,
} from "../src/obsidianPreprocess";

// ---------------------------------------------------------------------------
// Tables (F5)
// ---------------------------------------------------------------------------

test("a link that silently points at the wrong page is an error, degraded text a warning", () => {
	assert.equal(DIAGNOSTICS["ambiguous-stem-unresolved"].severity, "error");
	assert.equal(DIAGNOSTICS["landing-conflict"].severity, "error");
	assert.equal(DIAGNOSTICS["target-not-in-vault"].severity, "warning");
	assert.equal(DIAGNOSTICS["asset-link-dropped"].severity, "warning");
});

test("makeDiagnostic fills in the kind's default severity", () => {
	const d = makeDiagnostic("ambiguous-stem-unresolved", "a/b.md", "Target", "shown");
	assert.deepEqual(d, {
		kind: "ambiguous-stem-unresolved",
		severity: "error",
		sourcePath: "a/b.md",
		target: "Target",
		display: "shown",
	});
});

test("summariseDiagnostics reports a zero for every kind, and counts what it was given", () => {
	const summary = summariseDiagnostics([
		makeDiagnostic("target-not-in-vault", "a.md", "x"),
		makeDiagnostic("target-not-in-vault", "b.md", "y"),
		makeDiagnostic("block-ref-dropped", "a.md", "z"),
	]);
	assert.equal(Object.keys(summary).length, DIAGNOSTIC_KINDS.length);
	assert.equal(summary["target-not-in-vault"], 2);
	assert.equal(summary["block-ref-dropped"], 1);
	assert.equal(summary["asset-link-dropped"], 0);
});

test("rankPagesByDiagnostics puts the worst page first and keeps its diagnostics", () => {
	const diagnostics = [
		makeDiagnostic("target-not-in-vault", "few.md", "a"),
		makeDiagnostic("ambiguous-stem-unresolved", "many.md", "b"),
		makeDiagnostic("ambiguous-stem-unresolved", "many.md", "c"),
		makeDiagnostic("target-not-in-vault", "many.md", "d"),
	];
	const ranked = rankPagesByDiagnostics(diagnostics);
	assert.equal(ranked[0].sourcePath, "many.md");
	assert.equal(ranked[0].errors, 2);
	assert.equal(ranked[0].warnings, 1);
	assert.equal(ranked[0].diagnostics.length, 3);
	assert.equal(ranked[1].sourcePath, "few.md");
	assert.equal(ranked[1].errors, 0);
});

test("pages with equal counts are ordered by path, so a report is stable", () => {
	const ranked = rankPagesByDiagnostics([
		makeDiagnostic("target-not-in-vault", "b.md", "x"),
		makeDiagnostic("target-not-in-vault", "a.md", "y"),
	]);
	assert.deepEqual(
		ranked.map((r) => r.sourcePath),
		["a.md", "b.md"],
	);
});

// ---------------------------------------------------------------------------
// Emission from the preprocessors (F5)
// ---------------------------------------------------------------------------

const missing: LinkDestination = { kind: "text", problem: { kind: "target-not-in-vault" } };
const page = (title: string): LinkDestination => ({ kind: "page", title });

/** Run a link pass and collect what it reports. */
function collect(
	pass: (md: string, links: PageLinks, report: ReportLink) => string,
	md: string,
	resolve: (target: string) => LinkDestination,
) {
	const reports: string[] = [];
	const out = pass(md, { wikilink: resolve, relativeLink: resolve }, (kind, target, detail) => {
		reports.push(`${kind}: ${target} (${detail})`);
	});
	return { out, reports };
}

test("a link that goes nowhere is reported once, with its text, and stays readable", () => {
	assert.deepEqual(
		collect(preprocessWikilinks, "see [[Target|that]]", () => missing),
		{ out: "see that", reports: ["target-not-in-vault: Target|that (that)"] },
	);
	assert.deepEqual(
		collect(preprocessMarkdownLinks, "see [that](../a%20b.md)", () => missing),
		{ out: "see that", reports: ["target-not-in-vault: ../a%20b.md (that)"] },
	);
});

test("a link that leads somewhere can still have a problem to report", () => {
	const ambiguous: LinkDestination = {
		kind: "page",
		title: "Overview",
		problem: { kind: "ambiguous-stem-unresolved", detail: "x/Overview.md, y/Overview.md" },
	};
	const { out, reports } = collect(preprocessWikilinks, "[[Overview]]", () => ambiguous);
	assert.match(out, /confluence-wikilink:/);
	assert.deepEqual(reports, ["ambiguous-stem-unresolved: Overview (x/Overview.md, y/Overview.md)"]);
});

test("a block reference is reported and the link still goes to the page", () => {
	const { out, reports } = collect(preprocessWikilinks, "see [[Target#^abc123]]", () => page("Target Page"));
	assert.match(out, /confluence-wikilink:/);
	assert.deepEqual(reports, ["block-ref-dropped: Target#^abc123 (Target)"]);
	// The page is the first thing to fix when that is missing too.
	assert.deepEqual(collect(preprocessWikilinks, "[[Gone#^abc]]", () => missing).reports, [
		"target-not-in-vault: Gone#^abc (Gone)",
	]);
	assert.deepEqual(collect(preprocessWikilinks, "see [[#^abc]]", () => missing).reports, [
		"block-ref-dropped: #^abc (#^abc)",
	]);
});

test("a resolved link reports nothing", () => {
	assert.deepEqual(collect(preprocessWikilinks, "see [[Target]]", () => page("Target Page")).reports, []);
	assert.deepEqual(collect(preprocessMarkdownLinks, "see [t](Target.md)", () => page("Target Page")).reports, []);
});

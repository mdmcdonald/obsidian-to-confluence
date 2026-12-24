import { test } from "node:test";
import assert from "node:assert/strict";

import {
	DIAGNOSTICS,
	DIAGNOSTIC_KINDS,
	makeDiagnostic,
	rankPagesByDiagnostics,
	summariseDiagnostics,
} from "../src/linkDiagnostics";
import type { LinkDestination } from "../src/linkSyntax";
import { preprocessMarkdown } from "../src/obsidianPreprocess";
import { LINKS } from "./support/pipeline";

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
// What a report says (F5)
// ---------------------------------------------------------------------------

/** What is reported about a note whose links all go to one place. */
function reportsOn(markdown: string, destination: LinkDestination): string[] {
	const reports: string[] = [];
	const links = { ...LINKS, wikilink: () => destination, relativeLink: () => destination };
	preprocessMarkdown(markdown, links, (kind, target, detail) => {
		reports.push(`${kind}: ${target} (${detail})`);
	});
	return reports;
}

const missing: LinkDestination = { kind: "text", problem: { kind: "target-not-in-vault" } };
const page: LinkDestination = { kind: "page", title: "Target Page", headings: ["Intro"] };

test("a report names the target as written, and the text the reader sees", () => {
	assert.deepEqual(reportsOn("see [[Target|that]]", missing), ["target-not-in-vault: Target|that (that)"]);
	assert.deepEqual(reportsOn("see [*that*](../a%20b.md)", missing), ["target-not-in-vault: ../a%20b.md (that)"]);
});

test("a link that leads somewhere can still have a problem to report", () => {
	const problem = { kind: "ambiguous-stem-unresolved", detail: "x/Overview.md, y/Overview.md" } as const;
	assert.deepEqual(reportsOn("[[Overview]]", { kind: "page", title: "Overview", problem }), [
		"ambiguous-stem-unresolved: Overview (x/Overview.md, y/Overview.md)",
	]);
});

test("a missing heading is reported with the page it should be on", () => {
	assert.deepEqual(reportsOn("[[Target#Gone]]", page), ["heading-not-found: Gone (Target Page)"]);
	assert.deepEqual(reportsOn("[[Target#Intro]] [t](Target.md#intro)", page), []);
});

test("a block reference is only reported when its page is there", () => {
	assert.deepEqual(reportsOn("see [[Target#^abc123]]", page), ["block-ref-dropped: Target#^abc123 (Target)"]);
	assert.deepEqual(reportsOn("[[Gone#^abc]]", missing), ["target-not-in-vault: Gone#^abc (Gone)"]);
	assert.deepEqual(reportsOn("see [[#^abc]]", missing), ["block-ref-dropped: #^abc (#^abc)"]);
});

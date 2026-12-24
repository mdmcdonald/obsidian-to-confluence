import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CompletedView, PublishedPages } from "../src/CompletedModal";
import { makeDiagnostic } from "../src/diagnostics";
import type { OrphanSummary, UploadResults } from "../src/publishResults";

const NOTHING: UploadResults = {
	published: [],
	failedFiles: [],
	renamedFiles: [],
	skipped: 0,
	orphansHandled: null,
	diagnostics: [],
};

/** The modal's text, without markup. */
function text(outcome: Partial<UploadResults> | Error): string {
	const complete = outcome instanceof Error ? outcome : { ...NOTHING, ...outcome };
	return renderToStaticMarkup(createElement(CompletedView, { outcome: complete }))
		.replace(/<[^>]*>/g, " ")
		.replace(/&quot;/g, '"')
		.replace(/\s+/g, " ");
}

const orphans = (summary: Partial<OrphanSummary>): Partial<UploadResults> => ({
	orphansHandled: { action: "trash", ids: [], removed: [], alreadyGone: [], blogPosts: [], failed: [], ...summary },
});

test("a trash run lists what was trashed, what failed and what was already missing", () => {
	const shown = text(
		orphans({ ids: ["1", "2", "3", "4"], removed: ["1"], failed: ["2"], alreadyGone: ["3"], blogPosts: ["4"] }),
	);
	assert.match(shown, /1 page\(s\) trashed because their note is gone/);
	assert.match(shown, /Trashed: 1 /);
	assert.match(shown, /Could not be trashed \(tried again next time\): 2 /);
	assert.match(shown, /Already missing from Confluence, no longer tracked: 3 /);
	assert.match(shown, /Blog posts, left in Confluence and no longer tracked: 4 /);
	assert.doesNotMatch(shown, /Still in Confluence/);
});

test("a blocked removal names the limit and the setting, and does not mention a failure", () => {
	const shown = text(orphans({ ids: ["1", "2"], blockedByLimit: 1 }));
	assert.match(shown, /2 page\(s\) have lost their note — none were trashed/);
	assert.match(shown, /safety limit of 1/);
	assert.match(shown, /"Max pages to remove per publish"/);
	assert.match(shown, /Still in Confluence: 1, 2/);
	assert.doesNotMatch(shown, /Could not be trashed/);
});

test("report mode counts only the pages that are still there", () => {
	const shown = text(orphans({ action: "report", ids: ["1", "2"], alreadyGone: ["2"] }));
	assert.match(shown, /1 page\(s\) have lost their note — not removed/);
	assert.match(shown, /Still in Confluence: 1 /);
});

test("a publish in which nothing had changed does not question the settings", () => {
	const shown = text({ skipped: 3 });
	assert.match(shown, /3 note\(s\) unchanged — skipped/);
	assert.doesNotMatch(shown, /No notes to publish/);
	assert.match(text({}), /No notes to publish/);
});

test("an error that ended the publish is shown, also one without a message", () => {
	assert.match(text(new Error("HTTP 401: Bad credentials")), /Publish failed HTTP 401: Bad credentials/);
	assert.match(text(new Error("")), /Publish failed/);
});

test("the published pages are listed, with a remark at the ones whose labels changed", () => {
	const notes = [
		{ path: "a.md", url: "u", labelsChanged: false },
		{ path: "b.md", url: "u", labelsChanged: true },
	];
	const html = renderToStaticMarkup(createElement(PublishedPages, { notes }));
	assert.match(html, /<a href="u">a\.md<\/a><\/li>/);
	assert.match(html, /<a href="u">b\.md<\/a> \(labels changed\)<\/li>/);
});

test("the pages with the most errors come first, and none is left out", () => {
	const page = (name: string) => makeDiagnostic("target-not-in-vault", name, "x");
	const many = Array.from({ length: 12 }, (_, index) => page(`p${index}.md`));
	const shown = text({ diagnostics: [...many, makeDiagnostic("image-not-found", "worst.md", "x.png")] });
	assert.match(shown, /13 problem\(s\) found — 1 error\(s\)/);
	assert.match(shown, /worst\.md — ✗1 ⚠0 .*3 more page\(s\)/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CompletedView } from "../src/CompletedModal";
import type { OrphanSummary, UploadResults } from "../src/publishResults";

/** The modal's text, without markup. */
function text(results: Partial<UploadResults>): string {
	const uploadResults = { errorMessage: null, failedFiles: [], filesUploadResult: [], renamedFiles: [], ...results };
	return renderToStaticMarkup(createElement(CompletedView, { uploadResults }))
		.replace(/<[^>]*>/g, " ")
		.replace(/&quot;/g, '"')
		.replace(/\s+/g, " ");
}

const orphans = (summary: Partial<OrphanSummary>): Partial<UploadResults> => ({
	orphansHandled: { action: "trash", ids: [], removed: [], alreadyGone: [], failed: [], ...summary },
});

test("a trash run lists what was trashed, what failed and what was already missing", () => {
	const shown = text(orphans({ ids: ["1", "2", "3"], removed: ["1"], failed: ["2"], alreadyGone: ["3"] }));
	assert.match(shown, /1 page\(s\) trashed because their note is gone/);
	assert.match(shown, /Trashed: 1 /);
	assert.match(shown, /Could not be trashed \(tried again next time\): 2 /);
	assert.match(shown, /Already missing from Confluence, no longer tracked: 3 /);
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

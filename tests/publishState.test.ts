import { test } from "node:test";
import assert from "node:assert/strict";

import {
	detectOrphans,
	exceedsRemovalCap,
	planLabelChanges,
	withoutFolderRecords,
	type PublishRecord,
} from "../src/publishState";

const rec = (pageId: string, hash = "h"): PublishRecord => ({ pageId, hash });

const live = (paths: string[], pageIds: string[] = [], folderPages: Record<string, string | null> = {}) => ({
	paths: new Set(paths),
	pageIds: new Set(pageIds),
	parentPageId: "100",
	folderPageId: (path: string) => folderPages[path],
});

test("a deleted note's record is orphaned, the rest are kept", () => {
	const records = { "a.md": rec("1"), "b.md": rec("2") };
	assert.deepEqual(detectOrphans(records, live(["a.md"])), {
		kept: { "a.md": rec("1") },
		orphaned: { "b.md": rec("2") },
	});
});

test("a moved note is not orphaned once its new path is recorded", () => {
	const records = { "old.md": rec("1"), "new.md": rec("1") };
	assert.deepEqual(detectOrphans(records, live(["new.md"])), { kept: { "new.md": rec("1") }, orphaned: {} });
});

test("a moved note that has not been published from its new path keeps its old record", () => {
	const records = { "old.md": rec("1") };
	assert.deepEqual(detectOrphans(records, live(["new.md"], ["1"])), { kept: records, orphaned: {} });
});

test("a delete and a move together", () => {
	const records = { "a.md": rec("1"), "b.md": rec("2"), "b2.md": rec("2"), "c.md": rec("3") };
	assert.deepEqual(detectOrphans(records, live(["a.md", "b2.md"])), {
		kept: { "a.md": rec("1"), "b2.md": rec("2") },
		orphaned: { "c.md": rec("3") },
	});
});

test("nothing is orphaned when every note is live, or on a first run", () => {
	const records = { "a.md": rec("1"), "b.md": rec("2") };
	assert.deepEqual(detectOrphans(records, live(["a.md", "b.md"])), { kept: records, orphaned: {} });
	assert.deepEqual(detectOrphans({}, live(["a.md"])), { kept: {}, orphaned: {} });
});

test("a record without a page id is dropped", () => {
	assert.deepEqual(detectOrphans({ "a.md": rec("") }, live([])), { kept: {}, orphaned: {} });
});

test("the parent page is never orphaned, now or after the setting changed", () => {
	const records: Record<string, PublishRecord> = {
		"README.md": rec("100"),
		"old/README.md": { ...rec("50"), isParentPage: true },
	};
	assert.deepEqual(detectOrphans(records, live(["a.md"])), { kept: {}, orphaned: {} });
});

test("a landing note's page is orphaned only once its folder has a different page", () => {
	const records = { "Sub/README.md": rec("1") };
	const withFolderPage = (id: string | null) => live(["Sub/b.md"], [], { "Sub/README.md": id });
	assert.deepEqual(detectOrphans(records, withFolderPage("1")), { kept: {}, orphaned: {} }, "the folder kept the page");
	assert.deepEqual(detectOrphans(records, withFolderPage(null)), { kept: records, orphaned: {} }, "not known yet");
	assert.deepEqual(
		detectOrphans(records, withFolderPage("2")),
		{ kept: {}, orphaned: records },
		"the folder has a new page",
	);
});

test("records of folder pages are dropped", () => {
	const records = { "__folder__/Sub": rec("1"), "Docs/Sub": rec("2"), "Docs/a.md": rec("3"), "Docs/B.MD": rec("4") };
	assert.deepEqual(Object.keys(withoutFolderRecords(records)), ["Docs/a.md", "Docs/B.MD"]);
});

test("removal cap blocks a suspiciously large orphan set", () => {
	assert.equal(exceedsRemovalCap(26, 25), true);
	assert.equal(exceedsRemovalCap(25, 25), false); // exactly at the cap is allowed
	assert.equal(exceedsRemovalCap(1, 25), false);
	assert.equal(exceedsRemovalCap(1000, 0), false); // 0 disables the cap
});

// ---------------------------------------------------------------------------
// F8 — label ownership
//
// The rule the whole feature turns on: the plugin only ever removes labels it
// applied itself. Anything a human added in Confluence survives a republish.
// ---------------------------------------------------------------------------

test("a first publish adds its labels and removes nothing", () => {
	const plan = planLabelChanges(undefined, ["radar", "type-hub"], []);
	assert.deepEqual(plan.toAdd, ["radar", "type-hub"]);
	assert.deepEqual(plan.toRemove, []);
	assert.deepEqual(plan.toPreserve, []);
});

test("a label the plugin owned and no longer derives is removed", () => {
	const plan = planLabelChanges(["radar", "legacy"], ["radar"], ["radar", "legacy"]);
	assert.deepEqual(plan.toAdd, []);
	assert.deepEqual(plan.toRemove, ["legacy"]);
});

test("a label a human added in Confluence is never removed, only preserved", () => {
	const plan = planLabelChanges(["radar"], ["radar"], ["radar", "added-by-hand"]);
	assert.deepEqual(plan.toRemove, []);
	assert.deepEqual(plan.toPreserve, ["added-by-hand"]);
	assert.deepEqual(plan.toAdd, []);
});

test("a manual label the plugin now also derives is not listed for preservation", () => {
	// It is in `current`, so the normal publish path applies it anyway.
	const plan = planLabelChanges(["radar"], ["radar", "added-by-hand"], ["radar", "added-by-hand"]);
	assert.deepEqual(plan.toPreserve, []);
	assert.deepEqual(plan.toAdd, []);
	assert.deepEqual(plan.toRemove, []);
});

test("a label the plugin owned but that is already gone remotely is not re-removed", () => {
	const plan = planLabelChanges(["radar", "legacy"], ["radar"], ["radar"]);
	assert.deepEqual(plan.toRemove, []);
});

test("a derived label missing remotely is added", () => {
	const plan = planLabelChanges(["radar"], ["radar", "new-one"], ["radar"]);
	assert.deepEqual(plan.toAdd, ["new-one"]);
});

test("an unchanged republish issues no label operations at all", () => {
	const labels = ["radar", "type-hub"];
	const plan = planLabelChanges(labels, labels, labels);
	assert.deepEqual(plan.toAdd, []);
	assert.deepEqual(plan.toRemove, []);
	assert.deepEqual(plan.toPreserve, []);
});

test("a page the plugin has never touched keeps every remote label", () => {
	const plan = planLabelChanges(undefined, [], ["theirs-1", "theirs-2"]);
	assert.deepEqual(plan.toRemove, []);
	assert.deepEqual(plan.toPreserve, ["theirs-1", "theirs-2"]);
});

test("the publish record carries the labels the plugin applied", () => {
	const record: PublishRecord = { pageId: "1", hash: "h", labels: ["radar"] };
	assert.deepEqual(record.labels, ["radar"]);
	// A record written before F8 has no labels, which reads as "owns nothing".
	const legacy: PublishRecord = { pageId: "1", hash: "h" };
	assert.deepEqual(planLabelChanges(legacy.labels, [], ["theirs"]).toRemove, []);
});

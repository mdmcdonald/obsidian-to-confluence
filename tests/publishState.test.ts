import { test } from "node:test";
import assert from "node:assert/strict";

import {
	detectOrphans,
	exceedsRemovalCap,
	labelsToPreserve,
	ownedLabels,
	pageOwners,
	withoutFolderRecords,
	type PublishRecord,
} from "../src/publishState";

const rec = (pageId: string, hash = "h"): PublishRecord => ({ pageId, hash });

const live = (paths: string[], pageIds: string[] = [], folderPages: Record<string, string | null> = {}) => ({
	paths: new Set(paths),
	pageIds: new Set(pageIds),
	parentPageId: "100",
	server: "https://confluence.example.test",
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

test("labels people added are preserved, and the plugin's own are not", () => {
	const owned = new Set(["radar", "legacy"]);
	assert.deepEqual(labelsToPreserve(owned, ["radar"], ["radar", "legacy", "added-by-hand"]), ["added-by-hand"]);
	assert.deepEqual(labelsToPreserve(owned, ["added-by-hand"], ["added-by-hand"]), [], "sent anyway");
});

test("a page the plugin has no record of keeps every label", () => {
	assert.deepEqual(labelsToPreserve(undefined, [], ["theirs-1", "theirs-2"]), ["theirs-1", "theirs-2"]);
});

test("the plugin's labels belong to the page, whatever path the note had", () => {
	const owned = ownedLabels({
		"old.md": { ...rec("1"), labels: ["draft"] },
		"new.md": { ...rec("1"), labels: ["final"] },
		"other.md": rec("2"),
	});
	assert.deepEqual([...(owned.get("1") ?? [])], ["draft", "final"]);
	assert.deepEqual([...(owned.get("2") ?? [])], []);
});

// ---------------------------------------------------------------------------
// Page ownership
// ---------------------------------------------------------------------------

const SERVER = "https://confluence.example.test";
const owners = (ids: Record<string, string | undefined>, records: Record<string, PublishRecord> = {}) =>
	Object.fromEntries(pageOwners(Object.keys(ids), (path) => ids[path], records, SERVER));

test("a page belongs to the note that carries its id, not to the path it was recorded under", () => {
	const records = { "Plan.md": rec("1") };
	assert.deepEqual(owners({ "Plan.md": undefined, "Plan 2025.md": "1" }, records), { "1": "Plan 2025.md" });
	assert.deepEqual(owners({ "Plan.md": undefined }, records), { "1": "Plan.md" }, "no other note carries it");
	assert.deepEqual(owners({ "Plan.md": "2" }, records), { "2": "Plan.md" }, "the author chose another page");
});

test("a copied note does not take the original's page", () => {
	const ids = { "Note 1.md": "1", "Note.md": "1" };
	assert.deepEqual(owners(ids, { "Note.md": rec("1") }), { "1": "Note.md" });
	assert.deepEqual(owners(ids, { "Note 1.md": rec("1") }), { "1": "Note 1.md" }, "the record knows better");
	assert.deepEqual(owners(ids), { "1": "Note.md" }, "with no record, the shorter name is the original");
});

test("a record from another server says nothing about pages on this one", () => {
	const records = { "a.md": { ...rec("1"), server: "https://test.example" } };
	assert.deepEqual(owners({ "a.md": undefined }, records), {});
	assert.deepEqual(detectOrphans(records, live([])), { kept: {}, orphaned: {} });
	assert.deepEqual(detectOrphans(records, live(["a.md"])).kept, records);
});

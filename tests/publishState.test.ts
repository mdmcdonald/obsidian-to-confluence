import { test } from "node:test";
import assert from "node:assert/strict";

import {
	detectOrphans,
	exceedsRemovalCap,
	labelsToOwn,
	labelsToPreserve,
	migrateRecords,
	notesWithForeignIds,
	ownedLabels,
	pageOwners,
	recordPublished,
	separateReplacedNotes,
	type PublishRecord,
} from "../src/publishState";

const SERVER = "https://confluence.example.test";
const rec = (pageId: string, hash = "h"): PublishRecord => ({ pageId, hash });

const live = (paths: string[], pageIds: string[] = [], pending: string[] = []) => ({
	paths: new Set(paths),
	pageIds: new Set(pageIds),
	parentPageId: "100",
	server: SERVER,
	isFolderPending: (path: string) => pending.includes(path),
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
	const pending = live(["Sub/b.md"], [], ["Sub/README.md"]);
	assert.deepEqual(detectOrphans(records, pending), { kept: records, orphaned: {} });
	assert.deepEqual(detectOrphans(records, live(["Sub/b.md"])), { kept: {}, orphaned: records });
});

test("records of earlier versions: folder pages are dropped, and the parent page is marked", () => {
	const records = {
		"__folder__/Sub": rec("1"),
		"Docs/Sub": rec("2"),
		"Docs/a.md": rec("3"),
		"Docs/B.MD": rec("4"),
		"Docs/README.md": rec("100"),
	};
	assert.deepEqual(migrateRecords(records, "100"), {
		"Docs/a.md": rec("3"),
		"Docs/B.MD": rec("4"),
		"Docs/README.md": { ...rec("100"), isParentPage: true },
	});
});

test("a record whose path was given to another note no longer has a note", () => {
	const records: Record<string, PublishRecord> = {
		"replaced.md": rec("1"),
		"same.md": rec("2"),
		"new file.md": rec("3"),
		"README.md": { ...rec("100"), isParentPage: true },
		"elsewhere.md": { ...rec("5"), server: "https://test.example" },
	};
	const ids: Record<string, string> = { "replaced.md": "9", "same.md": "2", "README.md": "8", "elsewhere.md": "9" };
	const separated = separateReplacedNotes(records, (path) => ids[path], SERVER);
	const { "replaced.md": replaced, ...others } = records;
	assert.deepEqual(separated, { ...others, "replaced.md (page 1).md": replaced });
	assert.deepEqual(
		separateReplacedNotes(separated, (path) => ids[path], SERVER),
		separated,
		"once is enough",
	);
});

test("publishing a note keeps what is known about the other pages and notes involved", () => {
	const record = (pageId: string, more: Partial<PublishRecord> = {}) => ({
		pageId,
		server: SERVER,
		hash: "h",
		...more,
	});
	const records: Record<string, PublishRecord> = {
		"plan.md": record("1"),
		"README.md": record("100", { isParentPage: true }),
		"elsewhere.md": record("2", { server: "https://other.example.test" }),
	};
	recordPublished(records, "plan.md", record("2"));
	assert.equal(records["plan.md"].pageId, "2");
	assert.equal(records["plan.md (page 1).md"].pageId, "1", "the page of the note that was here before");
	assert.equal(records["elsewhere.md"].hash, "h", "the same number is another page there");

	recordPublished(records, "A/README.md", record("100", { isParentPage: true }));
	assert.equal(records["README.md"].hash, "", "the parent page shows another note now");
	recordPublished(records, "README.md", record("3"));
	assert.deepEqual(
		Object.keys(records).filter((path) => path.startsWith("README")),
		["README.md"],
	);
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
	const records = {
		"old.md": { ...rec("1"), labels: ["draft"] },
		"new.md": { ...rec("1"), labels: ["final"] },
		"other.md": rec("2"),
		"elsewhere.md": { ...rec("3"), labels: ["theirs"], server: "https://test.example" },
	};
	assert.deepEqual(
		[...ownedLabels(records, SERVER)].map(([id, labels]) => [id, labels && [...labels]]),
		[
			["1", ["draft", "final"]],
			["2", undefined],
		],
	);
});

test("a label that was there before belongs to a person, unless the records do not say", () => {
	const remote = ["radar", "hub"];
	assert.deepEqual(labelsToOwn(new Set(["radar"]), ["radar", "hub", "new"], remote), ["radar", "new"]);
	assert.deepEqual(labelsToOwn(new Set(), ["hub"], remote), []);
	assert.deepEqual(labelsToOwn(undefined, ["radar", "hub"], remote), ["radar", "hub"]);
});

// ---------------------------------------------------------------------------
// Page ownership
// ---------------------------------------------------------------------------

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
	assert.deepEqual(
		owners({ "Docs/a copy.md": "1", "Notes/a.md": "1" }, { "Docs/a.md": rec("1") }),
		{ "1": "Notes/a.md" },
		"the original has moved",
	);
});

test("a page id that is only known from another server is foreign, wherever the note is now", () => {
	const there = { server: "https://test.example" };
	const records = { "a.md": { ...rec("1"), ...there }, "b.md": { ...rec("2"), ...there }, "c.md": rec("2") };
	const ids: Record<string, string> = { "a.md": "7", "moved a.md": "1", "b.md": "2", "c.md": "2", "copy.md": "2" };
	assert.deepEqual(
		notesWithForeignIds([...Object.keys(ids), "no id.md"], (path) => ids[path], records, SERVER),
		["moved a.md", "b.md"],
	);
});

test("a record from another server says nothing about pages on this one", () => {
	const records = { "a.md": { ...rec("1"), server: "https://test.example" } };
	assert.deepEqual(owners({ "a.md": undefined }, records), {});
	assert.deepEqual(detectOrphans(records, live([])), { kept: {}, orphaned: {} });
	assert.deepEqual(detectOrphans(records, live(["a.md"])).kept, records);
});

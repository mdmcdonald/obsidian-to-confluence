import { test } from "node:test";
import assert from "node:assert/strict";

import {
	historyFrom,
	labelsToOwn,
	labelsToPreserve,
	PublishRecords,
	type LivePages,
	type PublishRecord,
} from "../src/publishState";

const SERVER = "https://confluence.example.test";
const ELSEWHERE = "https://other.example.test";
const rec = (pageId: string, more: Partial<PublishRecord> = {}): PublishRecord => ({ pageId, hash: "h", ...more });

/** Records that a test can look into, and what a publish to `SERVER` sees of them. */
function recorded(publishedPages: Record<string, PublishRecord>) {
	const history = { publishedPages: structuredClone(publishedPages) };
	return { history, records: new PublishRecords(history, SERVER) };
}

const live = (paths: string[], pageIds: string[] = [], pending: string[] = []): LivePages => ({
	paths: new Set(paths),
	pageIds: new Set(pageIds),
	parentPageId: "100",
	isFolderPending: (path: string) => pending.includes(path),
});

/** The pages whose note is gone, and the paths that are still recorded after looking for them. */
function orphansOf(publishedPages: Record<string, PublishRecord>, livePages: LivePages) {
	const { history, records } = recorded(publishedPages);
	const orphans = [...records.findOrphans(livePages)];
	return { orphans, paths: Object.keys(history.publishedPages) };
}

test("the page of a deleted note is orphaned, and stays recorded until it is forgotten", () => {
	const { history, records } = recorded({ "a.md": rec("1"), "b.md": rec("2") });
	const orphans = records.findOrphans(live(["a.md"]));
	assert.deepEqual([...orphans], ["2"]);
	assert.deepEqual(Object.keys(history.publishedPages), ["a.md", "b.md"]);
	records.forgetPages(orphans);
	assert.deepEqual(Object.keys(history.publishedPages), ["a.md"]);
});

test("a moved note is not orphaned once its new path is recorded", () => {
	const records = { "old.md": rec("1"), "new.md": rec("1") };
	assert.deepEqual(orphansOf(records, live(["new.md"])), { orphans: [], paths: ["new.md"] });
});

test("a moved note that has not been published from its new path keeps its old record", () => {
	assert.deepEqual(orphansOf({ "old.md": rec("1") }, live(["new.md"], ["1"])), { orphans: [], paths: ["old.md"] });
});

test("a record without a page id is dropped", () => {
	assert.deepEqual(orphansOf({ "a.md": rec("") }, live([])), { orphans: [], paths: [] });
});

test("the parent page is never orphaned, now or after the setting changed", () => {
	const records = { "README.md": rec("100"), "old/README.md": rec("50", { isParentPage: true }) };
	assert.deepEqual(orphansOf(records, live(["a.md"])), { orphans: [], paths: [] });
});

test("a landing note's page is orphaned only once its folder has a different page", () => {
	const records = { "Sub/README.md": rec("1") };
	const paths = ["Sub/README.md"];
	assert.deepEqual(orphansOf(records, live(["Sub/b.md"], [], paths)), { orphans: [], paths });
	assert.deepEqual(orphansOf(records, live(["Sub/b.md"])), { orphans: ["1"], paths });
});

test("records of earlier versions: folder pages are dropped, and the parent page is marked", () => {
	const records = {
		"__folder__/Sub": rec("1"),
		"Docs/Sub": rec("2"),
		"Docs/a.md": rec("3"),
		"Docs/B.MD": rec("4"),
		"Docs/README.md": rec("100"),
	};
	assert.deepEqual(historyFrom({ publishedPages: records }, "100").publishedPages, {
		"Docs/a.md": rec("3"),
		"Docs/B.MD": rec("4"),
		"Docs/README.md": rec("100", { isParentPage: true }),
	});
});

test("the history is taken from beside the settings, and starts empty", () => {
	const history = {
		publishedPages: { "a.md": rec("1") },
		lastPublishedAt: 1,
		lastPublishSucceeded: 2,
		lastPublishFailed: 3,
	};
	const stored = { ...history, accessToken: "pat" };
	assert.deepEqual(historyFrom(stored, "100"), history);
	for (const none of [null, {}]) assert.partialDeepStrictEqual(historyFrom(none, "100"), { publishedPages: {} });
});

test("a record whose path was given to another note no longer has a note", () => {
	const { "replaced.md": replaced, ...others } = {
		"replaced.md": rec("1"),
		"same.md": rec("2"),
		"new file.md": rec("3"),
		"README.md": rec("100", { isParentPage: true }),
		"elsewhere.md": rec("5", { server: ELSEWHERE }),
	};
	const ids: Record<string, string> = { "replaced.md": "9", "same.md": "2", "README.md": "8", "elsewhere.md": "9" };
	const { history, records } = recorded({ "replaced.md": replaced, ...others });
	for (const time of ["once", "again"]) {
		records.separateReplacedNotes((path) => ids[path]);
		assert.deepEqual(history.publishedPages, { ...others, "replaced.md (page 1).md": replaced }, time);
	}
});

test("publishing a note keeps what is known about the other pages and notes involved", () => {
	const { history, records } = recorded({
		"plan.md": rec("1"),
		"README.md": rec("100", { isParentPage: true }),
		"elsewhere.md": rec("2", { server: ELSEWHERE }),
	});
	records.add("plan.md", rec("2"));
	assert.deepEqual(records.of("plan.md"), rec("2", { server: SERVER }));
	assert.deepEqual(records.of("plan.md (page 1).md"), rec("1"), "the page of the note that was here before");
	assert.equal(history.publishedPages["elsewhere.md"].hash, "h", "the same number is another page there");

	records.add("A/README.md", rec("100", { isParentPage: true }));
	assert.equal(records.of("README.md")?.hash, "", "the parent page shows another note now");
	records.add("README.md", rec("3"));
	assert.deepEqual(
		Object.keys(history.publishedPages).filter((path) => path.startsWith("README")),
		["README.md"],
	);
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
	const { records } = recorded({
		"old.md": rec("1", { labels: ["draft"] }),
		"new.md": rec("1", { labels: ["final"] }),
		"other.md": rec("2"),
		"elsewhere.md": rec("3", { labels: ["theirs"], server: ELSEWHERE }),
	});
	assert.deepEqual(
		[...records.ownedLabels()].map(([id, labels]) => [id, labels && [...labels]]),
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

const owners = (ids: Record<string, string | undefined>, publishedPages: Record<string, PublishRecord> = {}) =>
	Object.fromEntries(recorded(publishedPages).records.owners(Object.keys(ids), (path) => ids[path]));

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
	const { records } = recorded({
		"a.md": rec("1", { server: ELSEWHERE }),
		"b.md": rec("2", { server: ELSEWHERE }),
		"c.md": rec("2"),
	});
	const ids: Record<string, string> = { "a.md": "7", "moved a.md": "1", "b.md": "2", "c.md": "2", "copy.md": "2" };
	assert.deepEqual(
		records.notesWithForeignIds([...Object.keys(ids), "no id.md"], (path) => ids[path]),
		["moved a.md", "b.md"],
	);
});

test("a record from another server says nothing about pages on this one, and is kept for that one", () => {
	const publishedPages = { "a.md": rec("1", { server: ELSEWHERE }) };
	assert.deepEqual(owners({ "a.md": undefined }, publishedPages), {});
	assert.deepEqual(orphansOf(publishedPages, live([])), { orphans: [], paths: [] });
	assert.deepEqual(orphansOf(publishedPages, live(["a.md"])), { orphans: [], paths: ["a.md"] });

	const { history, records } = recorded(publishedPages);
	assert.equal(records.of("a.md"), undefined);
	records.publishAgain("a.md");
	records.forgetPages(new Set(["1"]));
	assert.deepEqual([history.publishedPages, records.size], [publishedPages, 1]);
});

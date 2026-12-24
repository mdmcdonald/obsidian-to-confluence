import { test } from "node:test";
import assert from "node:assert/strict";

import { hasContent, rootLandingRefusal } from "../src/rootLanding";
import { problemsOf, startPlugin } from "./support/pluginHarness";

test("macros and images count as content, and blank markup does not", () => {
	for (const body of ["", "<p />", "<p>&nbsp;</p><p><br /></p>"]) assert.equal(hasContent(body), false, body);
	for (const body of [
		"<p>Text</p>",
		'<ac:structured-macro ac:name="pagetree" />',
		'<ac:image><ri:attachment ri:filename="a.png" /></ac:image>',
		'<img src="a.png" />',
	]) {
		assert.equal(hasContent(body), true, body);
	}
});

test("the parent page is only written when it is empty or the publisher edited it last", () => {
	const page = { id: "1", title: "Home", spaceKey: "S", version: 1, body: "<p>Text</p>", lastEditor: "alice" };
	assert.match(rootLandingRefusal(page, "publisher") ?? "", /last edited by alice/);
	assert.equal(rootLandingRefusal(page, "alice"), undefined);
	assert.equal(rootLandingRefusal({ ...page, body: "<p />" }, "publisher"), undefined);
});

const NOTES = { "Docs/README.md": "Welcome", "Docs/a.md": "A", "Docs/b.md": "B", "Docs/c.md": "C" };

test("an empty parent page that someone else made is filled, once per publish", async () => {
	const h = await startPlugin(NOTES, { publishRootLanding: true, batchSize: 1 });
	h.dc.page("Home").lastEditor = "alice";
	const results = await h.publish();
	assert.deepEqual(results.failedFiles, []);
	assert.match(h.dc.page("Home").body, /Welcome/);
	assert.equal(h.dc.bodyWrites("100"), 1);
	assert.equal(results.published.length, 4);

	h.edit("Docs/a.md", "A again");
	await h.publish();
	assert.equal(h.dc.bodyWrites("100"), 0);
});

test("a parent page that someone edited since the last publish is left alone, and that is reported", async () => {
	const h = await startPlugin(NOTES, { publishRootLanding: true });
	await h.publish();
	Object.assign(h.dc.page("Home"), { body: "<p>By hand</p>", lastEditor: "alice" });
	h.edit("Docs/README.md", "Welcome again");

	const results = await h.publish();

	assert.equal(h.dc.page("Home").body, "<p>By hand</p>");
	assert.deepEqual(
		results.diagnostics.map(({ kind, subject }) => [kind, subject]),
		[["root-landing-refused", "the parent page has content last edited by alice"]],
	);
	assert.match(h.dc.page("README").body, /Welcome again/, "the note gets a page of its own instead");
});

test("a root landing note that is not where the page tree starts is reported", async () => {
	const settings = { publishRootLanding: true };
	const reasons = async (notes: Parameters<typeof startPlugin>[0]) => {
		const h = await startPlugin(notes, settings);
		const { diagnostics } = await h.dryRun();
		assert.deepEqual((await h.publish()).diagnostics, diagnostics, "a publish says the same as the check");
		assert.equal(h.dc.page("Home").body, "");
		return diagnostics.map(({ kind, subject }) => `${kind}: ${subject}`);
	};
	const shared = "which is the folder that all published notes share";
	assert.deepEqual(await reasons({ "Docs/a.md": "A", "Docs/Sub/b.md": "B" }), [
		'root-landing-refused: there is no README or index note in "Docs"',
	]);
	assert.deepEqual(await reasons({ ...NOTES, "Other/x.md": { frontmatter: { "connie-publish": true } } }), [
		`root-landing-refused: there is no README or index note in the vault's top folder, ${shared}`,
	]);
	assert.deepEqual(await reasons({ "Docs/Sub/b.md": "B" }), [
		`root-landing-refused: there is no README or index note in "Docs/Sub", ${shared}`,
	]);
});

test("the check gives the root landing note the place that a publish gives it", async () => {
	const h = await startPlugin(
		{
			"Docs/README.md": "# Handbook\n\n[start](#nowhere)",
			"Docs/radar/index.md": "# Handbook\n\n[home](../) [nowhere](../README.md#nowhere)",
			"Docs/lidar/index.md": "# Handbook",
		},
		{ publishRootLanding: true },
	);
	h.dc.page("Home").title = "the parent page"; // as the check calls it
	const check = await h.dryRun();
	const publish = await h.publish();
	assert.deepEqual([check.diagnostics, check.renames], [publish.diagnostics, publish.renamedFiles]);
	assert.deepEqual(problemsOf(check), ["heading-not-found: Docs/README.md", "heading-not-found: Docs/radar/index.md"]);
	assert.match(check.report, /`Docs\/README\.md` replaces the text of the parent page/);
});

test("a single note that is named like its folder is written into the parent page", async () => {
	const h = await startPlugin({ "Docs/Docs.md": "Welcome [here](./)" }, { publishRootLanding: true });
	const results = await h.publish();
	assert.deepEqual([problemsOf(results), h.dc.titles()], [[], ["Home"]]);
	assert.match(h.dc.page("Home").body, /Welcome .*ri:content-title="Home"/);
});

test("the root landing note is written again after another note was in the parent page", async () => {
	const h = await startPlugin(
		{ "Docs/README.md": "Root", "Docs/A/README.md": "Landing of A", "Docs/A/a.md": "A", "Docs/B/b.md": "B" },
		{ publishRootLanding: true },
	);
	await h.publish();
	await h.configure({ folderToPublish: "Docs/A" });
	await h.publish();
	assert.match(h.dc.page("Home").body, /Landing of A/);
	await h.configure({ folderToPublish: "Docs" });
	await h.publish();
	assert.match(h.dc.page("Home").body, /Root/);
	assert.equal((await h.publish()).skipped, 4);
});

test("a parent page that cannot be read ends the publish before anything is written", async () => {
	const h = await startPlugin(NOTES, { confluenceParentId: "999" });
	await assert.rejects(h.publish(), /Could not read the parent page \(999\)/);
	assert.deepEqual(h.dc.titles(), ["Home"]);
});

test("a mention in the root landing note is a mention on the parent page", async () => {
	const h = await startPlugin(
		{ "Docs/README.md": "Ask [Ann](mention:abc)", "Docs/a.md": "Ask [Ann](mention:abc)", "Docs/b.md": "B" },
		{ publishRootLanding: true },
	);
	await h.publish();
	assert.match(h.dc.page("a").body, /<ri:user ri:userkey="abc" \/>/);
	assert.equal(h.dc.page("Home").body, h.dc.page("a").body);
});

test("a root landing note that had a page of its own before is recognised as unchanged", async () => {
	const h = await startPlugin(NOTES);
	await h.publish();
	await h.configure({ publishRootLanding: true });
	await h.publish();
	assert.match(h.dc.page("Home").body, /Welcome/);
	assert.equal((await h.publish()).skipped, 4);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PageSettingsForm } from "../src/ConfluencePerPageForm";
import { fieldErrors, PAGE_SETTING_NAMES, pageFields, valuesToWrite } from "../src/pageSettings";
import { startPlugin } from "./support/pluginHarness";

test("a note without frontmatter has every field, and none is written", () => {
	const fields = pageFields(undefined);
	assert.deepEqual(Object.keys(fields), PAGE_SETTING_NAMES);
	assert.deepEqual(fields.publish, { value: false, isSet: false });
	assert.deepEqual(fields.contentType, { value: "page", isSet: false });
	assert.deepEqual(valuesToWrite(fields), {});
});

test("the form does not show a page as pinned when its note does not say so", async () => {
	await startPlugin({}); // starting the plugin used to change the library's default
	assert.equal(pageFields({}).dontChangeParentPageId.value, false);
	assert.equal(pageFields({ "connie-dont-change-parent-page": true }).dontChangeParentPageId.value, true);
});

test("hand-written frontmatter is read in the form that Obsidian accepts", () => {
	const fields = pageFields({ tags: "one", "connie-page-id": 123, "connie-publish": "true", "connie-title": null });
	assert.deepEqual(fields.tags, { value: ["one"], isSet: true });
	assert.deepEqual(fields.pageId, { value: "123", isSet: true });
	assert.deepEqual(fieldErrors("pageId", fields.pageId), []);
	assert.deepEqual(fields.publish, { value: true, isSet: true });
	assert.deepEqual(fields.pageTitle, { value: "", isSet: false });
});

test("only a field that will be written can have an error", () => {
	assert.equal(fieldErrors("pageId", { value: "abc", isSet: true }).length, 1);
	assert.deepEqual(fieldErrors("pageId", { value: "abc", isSet: false }), []);
	assert.deepEqual(fieldErrors("pageId", { value: "", isSet: true }), []);
});

test("an empty text takes the property out, and an empty tag is left out", () => {
	const fields = pageFields({ "connie-title": "Old", tags: ["a"] });
	fields.pageTitle.value = "";
	fields.tags.value = ["a", " "];
	assert.deepEqual(valuesToWrite(fields), { pageTitle: undefined, tags: ["a"] });
});

test("the form shows every property, with a tick at the ones the note has", () => {
	const html = renderToStaticMarkup(
		createElement(PageSettingsForm, { initialFields: pageFields({ tags: ["x", "y"] }), onSubmit() {} }),
	);
	assert.match(html, /id="tags-isSet"[^>]*checked/);
	assert.doesNotMatch(html, /id="publish-isSet"[^>]*checked/);
	assert.match(html, /value="x".*value="y"/);
	assert.match(html, /<option selected="">page<\/option>/);
});

test("the values are written into the note's frontmatter", async () => {
	const harness = await startPlugin({ "Docs/a.md": "Text", "Docs/b.md": { frontmatter: { "connie-title": "B" } } });
	const { save } = harness.pageSettingsForm("Docs/a.md");
	assert.equal(await save({ publish: false, tags: ["x"] }), true);
	assert.deepEqual(harness.frontmatter("Docs/a.md"), { "connie-publish": false, tags: ["x"] });
	await harness.pageSettingsForm("Docs/b.md").save({ pageTitle: undefined });
	assert.equal(harness.frontmatter("Docs/b.md"), undefined);
});

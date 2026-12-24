/** What the converter makes of the library's documents. For Markdown to page, see pipeline.test.ts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { convertAdfToStorageFormat } from "../src/AdfToStorageFormat";
import { encodeBlock, encodeMark, METADATA_LANGUAGE, type MetaField, type PageLink } from "../src/sentinels";

const HIGHLIGHT = `<span style="background-color: rgb(255,248,179)">`;

const convert = (...content: unknown[]) => convertAdfToStorageFormat({ type: "doc", content });
const text = (value: string, ...marks: string[]) => ({
	type: "text",
	text: value,
	marks: marks.map((type) => ({ type })),
});
const paragraph = (...content: unknown[]) => ({ type: "paragraph", content });
const inline = (...content: unknown[]) => convert(paragraph(...content));
const link = (payload: PageLink) => text(encodeMark({ link: payload }));

const row = (type: "tableHeader" | "tableCell", ...cells: string[]) => ({
	type: "tableRow",
	content: cells.map((cell) => ({ type, content: [paragraph(text(cell))] })),
});

// -- Text ---------------------------------------------------------------------

test("tags with attributes and unknown tags stay text", () => {
	assert.equal(inline(text("max<strong value>100")), "<p>max&lt;strong value&gt;100</p>");
	assert.equal(inline(text("<note>hi</note>")), "<p>&lt;note&gt;hi&lt;/note&gt;</p>");
	assert.equal(inline(text("a < b & c")), "<p>a &lt; b &amp; c</p>");
});

test("a highlight can start and end in different text nodes", () => {
	const highlighted = `<p>${HIGHLIGHT}<strong>bold</strong></span></p>`;
	assert.equal(inline(text("=="), text("bold", "strong"), text("==")), highlighted);
	assert.equal(inline(text("=="), text(""), text("bold", "strong"), text(""), text("==")), highlighted);
});

test("a highlight directly in a table cell is shown", () => {
	const cell = { type: "tableCell", content: [text("==hi==")] };
	assert.match(
		convert({ type: "table", content: [{ type: "tableRow", content: [cell] }] }),
		/<td><span [^>]+>hi<\/span><\/td>/,
	);
});

test("a mark the library deleted does no harm", () => {
	assert.equal(inline({ type: "text", text: "Page", marks: [null] }), "<p>Page</p>");
});

test("characters that XML cannot hold are left out, and pairs that form one character are kept", () => {
	assert.equal(inline(text("a\u000b\ud800b \u{1f600}\ufffe")), "<p>ab \u{1f600}</p>");
	assert.match(convert({ type: "codeBlock", content: [text("\u001b[0m")] }), /<!\[CDATA\[\[0m\]\]>/);
});

test("an end of a CDATA section inside code is kept", () => {
	const page = convert({ type: "codeBlock", content: [text("before ]]> after")] });
	assert.ok(page.includes("before ]]]]><![CDATA[> after"), page);
});

// -- Links ----------------------------------------------------------------------

test("a page link names the page, and drops the spaces from its anchor", () => {
	assert.equal(
		inline(link({ kind: "page", title: 'Q&A "x"', anchor: "My Heading", display: "see > it" })),
		`<p><ac:link ac:anchor="MyHeading"><ri:page ri:content-title="Q&amp;A &quot;x&quot;" />` +
			`<ac:plain-text-link-body><![CDATA[see > it]]></ac:plain-text-link-body></ac:link></p>`,
	);
});

test("a link to a heading on the same page names no page", () => {
	assert.equal(
		inline(link({ kind: "anchor", anchor: "Local", display: "Local" })),
		`<p><ac:link ac:anchor="Local"><ac:plain-text-link-body><![CDATA[Local]]></ac:plain-text-link-body></ac:link></p>`,
	);
});

test("an attachment link names the file and no page", () => {
	assert.equal(
		inline(link({ kind: "attachment", filename: 'a&b"c.py', display: "the script" })),
		`<p><ac:link><ri:attachment ri:filename="a&amp;b&quot;c.py" />` +
			`<ac:plain-text-link-body><![CDATA[the script]]></ac:plain-text-link-body></ac:link></p>`,
	);
});

test("a code block that only looks like the plugin's own stays code", () => {
	assert.equal(
		convert({ type: "codeBlock", attrs: { language: METADATA_LANGUAGE }, content: [text("Written by hand")] }),
		`<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">confluence-metadata</ac:parameter>` +
			`<ac:plain-text-body><![CDATA[Written by hand]]></ac:plain-text-body></ac:structured-macro>`,
	);
});

// -- Blocks ---------------------------------------------------------------------

test("a column of numbers is aligned to the right", () => {
	const page = convert({
		type: "table",
		content: [
			row("tableHeader", "Name", "Value"),
			row("tableCell", "range", "100 km"),
			row("tableCell", "rate", "5 ms"),
			row("tableCell", "gain", "n/a"),
		],
	});
	assert.ok(page.includes(`<th><p>Name</p></th><th style="text-align: right"><p>Value</p></th>`), page);
	assert.ok(page.includes(`<td style="text-align: right"><p>100 km</p></td>`), page);
});

test("an empty paragraph is left out", () => {
	assert.equal(
		convert(paragraph(text("a")), paragraph(), { type: "paragraph" }, paragraph(text("b"))),
		"<p>a</p><p>b</p>",
	);
});

test("a task list uses Data Center's own elements", () => {
	const item = (state: string, name: string) => ({ type: "taskItem", attrs: { state }, content: [text(name)] });
	assert.equal(
		convert({ type: "taskList", content: [item("TODO", "Open"), item("DONE", "Done")] }),
		"<ac:task-list><ac:task><ac:task-status>incomplete</ac:task-status><ac:task-body>Open</ac:task-body></ac:task>" +
			"<ac:task><ac:task-status>complete</ac:task-status><ac:task-body>Done</ac:task-body></ac:task></ac:task-list>",
	);
});

test("a mention names the user, and a status has one of Data Center's colours", () => {
	assert.equal(
		inline({ type: "mention", attrs: { id: "user-key" } }),
		`<p><ac:link><ri:user ri:userkey="user-key" /></ac:link></p>`,
	);
	assert.match(
		inline({ type: "status", attrs: { text: "Blocked", color: "purple" } }),
		/<ac:parameter ac:name="title">Blocked<\/ac:parameter><ac:parameter ac:name="colour">Blue</,
	);
});

// -- Macros ---------------------------------------------------------------------

test("a panel from an adf code block becomes the closest Data Center macro", () => {
	const panel = (panelType: string) =>
		convert({ type: "panel", attrs: { panelType }, content: [paragraph(text("x"))] });
	const macro = (name: string) =>
		`<ac:structured-macro ac:name="${name}"><ac:rich-text-body><p>x</p></ac:rich-text-body></ac:structured-macro>`;
	assert.equal(panel("info"), macro("info"));
	assert.equal(panel("success"), macro("tip"));
	assert.equal(panel("error"), macro("warning"));
	assert.equal(panel("custom"), macro("info"));
});

test("a macro without a body keeps its parameters, as on the library's folder pages", () => {
	const macroParams = { root: { value: "@self" }, startDepth: { value: 1 }, unset: {} };
	assert.equal(
		inline({ type: "inlineExtension", attrs: { extensionKey: "pagetree", parameters: { macroParams } } }),
		`<p><ac:structured-macro ac:name="pagetree"><ac:parameter ac:name="root">@self</ac:parameter>` +
			`<ac:parameter ac:name="startDepth">1</ac:parameter></ac:structured-macro></p>`,
	);
});

test("a macro with a body keeps its content", () => {
	assert.equal(
		convert({ type: "bodiedExtension", attrs: { extensionKey: "info" }, content: [paragraph(text("hi"))] }),
		`<ac:structured-macro ac:name="info"><ac:rich-text-body><p>hi</p></ac:rich-text-body></ac:structured-macro>`,
	);
});

test("the metadata panel is a Page Properties macro with links to related pages", () => {
	const fields: MetaField[] = [
		{ label: "Type", values: [{ text: "Tool & rig" }, { text: "x<sub>2</sub>" }] },
		{
			label: "Parent",
			values: [{ text: "P", link: { kind: "page", title: "Overview", anchor: "Section One", display: "P" } }],
		},
		{ label: "Empty", values: [] },
	];
	const [, language, code] = /^```(\S+)\n(.*)\n```$/s.exec(encodeBlock(METADATA_LANGUAGE, fields))!;
	const block = (value: string) => convert({ type: "codeBlock", attrs: { language }, content: [text(value)] });
	assert.equal(
		block(code),
		`<ac:structured-macro ac:name="details"><ac:rich-text-body><table><tbody>` +
			`<tr><th><p>Type</p></th><td><p>Tool &amp; rig, x<sub>2</sub></p></td></tr>` +
			`<tr><th><p>Parent</p></th><td><p><ac:link ac:anchor="SectionOne"><ri:page ri:content-title="Overview" />` +
			`<ac:plain-text-link-body><![CDATA[P]]></ac:plain-text-link-body></ac:link></p></td></tr>` +
			`</tbody></table></ac:rich-text-body></ac:structured-macro>`,
	);
});

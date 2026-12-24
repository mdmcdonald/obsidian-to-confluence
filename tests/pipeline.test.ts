/** Markdown to page, through the real library. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { StorageFormatOptions } from "../src/AdfToStorageFormat";
import { render } from "./support/pipeline";

/** The page for Markdown that must neither lose text nor cause a report. */
function pageOf(markdown: string, options?: StorageFormatOptions): string {
	const { page, problems, lost } = render(markdown, options);
	assert.deepEqual({ problems, lost }, { problems: [], lost: [] }, page);
	return page;
}

const link = (title: string, display = title, anchor?: string) =>
	`<ac:link${anchor ? ` ac:anchor="${anchor}"` : ""}><ri:page ri:content-title="${title}" />` +
	`<ac:plain-text-link-body><![CDATA[${display}]]></ac:plain-text-link-body></ac:link>`;
const localLink = (anchor: string, display: string) =>
	`<ac:link ac:anchor="${anchor}"><ac:plain-text-link-body><![CDATA[${display}]]></ac:plain-text-link-body></ac:link>`;
const image = (name: string) => `<ac:image><ri:attachment ri:filename="${name}" /></ac:image>`;
const macro = (name: string, title: string | undefined, body: string) =>
	`<ac:structured-macro ac:name="${name}">${title ? `<ac:parameter ac:name="title">${title}</ac:parameter>` : ""}` +
	`<ac:rich-text-body>${body}</ac:rich-text-body></ac:structured-macro>`;
const code = (body: string, language?: string) =>
	`<ac:structured-macro ac:name="code">${language ? `<ac:parameter ac:name="language">${language}</ac:parameter>` : ""}` +
	`<ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`;
const maths = (tex: string) =>
	`<ac:structured-macro ac:name="mathinline"><ac:parameter ac:name="body">${tex}</ac:parameter></ac:structured-macro>`;
const mathsBlock = (tex: string) =>
	`<ac:structured-macro ac:name="mathblock"><ac:plain-text-body><![CDATA[${tex}]]></ac:plain-text-body></ac:structured-macro>`;
const table = (header: string[], ...rows: string[][]) => {
	const line = (tag: string, cells: string[]) =>
		`<tr>${cells.map((cell) => `<${tag}>${cell && `<p>${cell}</p>`}</${tag}>`).join("")}</tr>`;
	return `<table class="default"><tbody>${line("th", header)}${rows.map((row) => line("td", row)).join("")}</tbody></table>`;
};

// -- Code -----------------------------------------------------------------------

test("Obsidian syntax inside code is shown as it is", () => {
	assert.equal(
		pageOf("``a ` [[Page]]`` and `%%x%% $y$ ==z==`"),
		"<p><code>a ` [[Page]]</code> and <code>%%x%% $y$ ==z==</code></p>",
	);
	assert.equal(pageOf("````\n```\n[[Page]] $x$\n```\n````"), code("```\n[[Page]] $x$\n```"));
	assert.equal(pageOf("Text\n\n    [[Page]] %%x%%"), `<p>Text</p>${code("[[Page]] %%x%%")}`);
	assert.equal(pageOf("~~~\n<!-- x -->\n~~~"), code("&lt;!-- x --&gt;".replace(/&lt;/g, "<").replace(/&gt;/g, ">")));
});

test("indented text in a list is not code", () => {
	assert.equal(
		pageOf("- top\n\t- see [[Page]] $x$\n\n\t  more [o](Other.md)"),
		`<ul><li><p>top</p><ul><li><p>see ${link("Page")} ${maths("x")}</p><p>more ${link("Other", "o")}</p></li></ul></li></ul>`,
	);
});

test("a backtick without a partner does not swallow what follows", () => {
	assert.equal(pageOf("stray `[[Page]]"), `<p>stray \`${link("Page")}</p>`);
	assert.equal(
		pageOf("The `-x flag.\n\nRun `foo` on [[Page]]"),
		`<p>The \`-x flag.</p><p>Run <code>foo</code> on ${link("Page")}</p>`,
	);
	assert.equal(
		pageOf("- press ` key\n- [[Page]] and ` x"),
		`<ul><li><p>press \` key</p></li><li><p>${link("Page")} and \` x</p></li></ul>`,
	);
	assert.equal(
		pageOf("`C:\\temp\\` and [[Page]] `x`"),
		`<p><code>C:\\temp\\</code> and ${link("Page")} <code>x</code></p>`,
	);
});

test("things that touch stay separate", () => {
	assert.equal(pageOf("`code`[[Page]]"), `<p><code>code</code>${link("Page")}</p>`);
	assert.equal(pageOf("[[Page]][[Other]]"), `<p>${link("Page")}${link("Other")}</p>`);
	assert.equal(pageOf("[a](Other.md)[[Page]]$x$"), `<p>${link("Other", "a")}${link("Page")}${maths("x")}</p>`);
	assert.equal(pageOf("$a$$b$"), `<p>${maths("a")}${maths("b")}</p>`);
	assert.equal(pageOf("`a`**[[Page]]b**"), `<p><code>a</code><strong>${link("Page")}</strong><strong>b</strong></p>`);
	assert.equal(pageOf("[see $x$](Other.md)"), `<p>${link("Other", "see x")}</p>`);
});

// -- Comments -------------------------------------------------------------------

test("comments are not published, even around code and lists", () => {
	assert.equal(pageOf("a %%secret `code` more%% b"), "<p>a  b</p>");
	assert.equal(pageOf("x\n\n%%\n```js\nsecret\n```\nmore\n%%\n\ny"), "<p>x</p><p>y</p>");
	assert.equal(pageOf("%%\n- a\n\t- secret\n%%\ny"), "<p>y</p>");
	assert.equal(pageOf("- %%x%%\n\n  a\n- b"), "<ul><li><p>a</p></li><li><p>b</p></li></ul>");
	assert.equal(pageOf("  %%x%% <!-- y --> [[Page]]"), `<p>${link("Page")}</p>`);
	assert.equal(pageOf("- %%x%%  a\n\n  b"), "<ul><li><p>a</p><p>b</p></li></ul>");
	assert.equal(pageOf("<!-- nav -->\n[a](Other.md)\n<!-- end -->\n\nb"), `<p>${link("Other", "a")}</p><p>b</p>`);
});

test("a link in a comment is not reported", () => {
	assert.equal(pageOf("keep %%[[Secret]] <!-- ![[gone.png]] -->%% end"), "<p>keep  end</p>");
});

test("a percent sign in code does not start or end a comment", () => {
	assert.equal(
		pageOf("100%% sure\n\n```mermaid\n%% theme\n```\n\nend"),
		`<p>100%% sure</p>${code("%% theme")}<p>end</p>`,
	);
});

// -- Quotes and callouts ----------------------------------------------------------

test("a quote keeps everything in it", () => {
	assert.equal(
		pageOf("before\n> a\nlazy\n\nafter"),
		"<p>before</p><blockquote><p>a<br />lazy</p></blockquote><p>after</p>",
	);
	assert.equal(
		pageOf("> # H\n> - a\n>\n> ```js\n> x > y\n> ```\n>\n> | a | b |\n> |---|---|\n> | 1 | 2 |\n>\n> > nested"),
		`<blockquote><h1>H</h1><ul><li><p>a</p></li></ul>${code("x > y", "javascript")}` +
			`${table(["a", "b"], ["1", "2"])}<blockquote><p>nested</p></blockquote></blockquote>`,
	);
	assert.equal(
		pageOf("- > q\n  > r\n- s"),
		"<ul><li><blockquote><p>q<br />r</p></blockquote></li><li><p>s</p></li></ul>",
	);
});

test("a callout becomes the closest macro, with its title", () => {
	assert.equal(pageOf("> [!note] My **title**\n> body"), macro("note", "My title", "<p>body</p>"));
	assert.equal(pageOf("> [!danger]\n> body"), macro("warning", "Danger", "<p>body</p>"));
	assert.equal(pageOf("> [!SUCCESS] Done\n> body"), macro("tip", "Done", "<p>body</p>"));
	assert.equal(pageOf("> [!my-type|meta] Title\n> body"), macro("info", "Title", "<p>body</p>"));
});

test("code that never closes ends with its quote", () => {
	assert.equal(
		pageOf("> - ```\n>   a\n>\n> c\n\nb"),
		`<blockquote><ul><li>${code("a\n")}</li></ul><p>c</p></blockquote><p>b</p>`,
	);
	assert.equal(pageOf("> ```\n> a\n\nb"), `<blockquote>${code("a")}</blockquote><p>b</p>`);
	assert.equal(pageOf("> ```\n> a\n> ```\n\nb"), `<blockquote>${code("a")}</blockquote><p>b</p>`);
});

test("the first line of a callout is its text when there is nothing else, or a link in it", () => {
	assert.equal(pageOf("> [!info] Only `this`"), macro("info", undefined, "<p>Only <code>this</code></p>"));
	assert.equal(
		pageOf("> [!info] See [[Page]]\n> body"),
		macro("info", undefined, `<p>See ${link("Page")}</p><p>body</p>`),
	);
});

test("a foldable callout becomes an expand macro", () => {
	assert.equal(pageOf("> [!note]- Folded\n> body"), macro("expand", "Folded", "<p>body</p>"));
	assert.equal(pageOf("> [!note]+\n> body"), macro("expand", "Note", "<p>body</p>"));
	assert.equal(
		pageOf("> [!note]- See [[Page]]\n> body"),
		macro("expand", "See Page", `<p>See ${link("Page")}</p><p>body</p>`),
	);
});

test("callouts can hold lists and other callouts, and can be in a list", () => {
	assert.equal(
		pageOf("> [!note] T\n> - a\n>   - b\n>\n> > [!tip] U\n> > c"),
		macro("note", "T", `<ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul>${macro("tip", "U", "<p>c</p>")}`),
	);
	assert.equal(
		pageOf("1. one\n   > [!warning] careful\n   > now\n2. two"),
		`<ol><li><p>one</p>${macro("warning", "careful", "<p>now</p>")}</li><li><p>two</p></li></ol>`,
	);
});

// -- Links ------------------------------------------------------------------------

test("a wikilink leads to its page, with its alias as the text", () => {
	assert.equal(pageOf("[[Page]] [[Page|the *alias*]]"), `<p>${link("Page")} ${link("Page", "the alias")}</p>`);
	assert.equal(
		pageOf("- a\n\t- **[[Page]]**"),
		`<ul><li><p>a</p><ul><li><p><strong>${link("Page")}</strong></p></li></ul></li></ul>`,
	);
	assert.equal(pageOf("| a |\n|---|\n| [[Page\\|P]] |"), table(["a"], [link("Page", "P")]));
	assert.equal(
		pageOf("> - see [[Page|the\n>   page]]"),
		`<blockquote><ul><li><p>see ${link("Page", "the page")}</p></li></ul></blockquote>`,
	);
	assert.equal(pageOf("[[ and [[Page]]\n\n]]"), `<p>[[ and ${link("Page")}</p><p>]]</p>`);
});

test("a Markdown link can have a title, brackets, spaces and code", () => {
	assert.equal(pageOf('[a](Other.md "title")'), `<p>${link("Other", "a")}</p>`);
	assert.equal(pageOf("[a [b]](<my file (v2).md>)"), `<p>${link("my file (v2)", "a [b]")}</p>`);
	assert.equal(pageOf("[c](my%20file%20(v2).md)"), `<p>${link("my file (v2)", "c")}</p>`);
	assert.equal(
		pageOf("[see `x`](Other.md) [**b**](Other.md)"),
		`<p>${link("Other", "see x")} ${link("Other", "b")}</p>`,
	);
	assert.equal(
		pageOf("[my_file_name](Other.md) [a\\_b](Other.md)"),
		`<p>${link("Other", "my_file_name")} ${link("Other", "a_b")}</p>`,
	);
});

test("a link to an attached file leads to the attachment", () => {
	assert.match(pageOf("[the script](scripts/run.py)"), /<ri:attachment ri:filename="scripts\/run\.py" \/>/);
});

test("an outside address stays an ordinary link", () => {
	assert.equal(pageOf("[a](https://example.com/a.md)"), `<p><a href="https://example.com/a.md">a</a></p>`);
	assert.equal(pageOf("[`npm`](https://example.com)"), `<p><a href="https://example.com">npm</a></p>`);
	assert.equal(pageOf("[a]: https://example.com\n\n[a]"), `<p><a href="https://example.com">a</a></p>`);
});

test("a link to a heading uses the heading's text, however the link writes it", () => {
	assert.equal(pageOf("[[Page#Intro]]"), `<p>${link("Page", "Page > Intro", "Intro")}</p>`);
	assert.equal(pageOf("[[Page#Chapter#Intro|i]]"), `<p>${link("Page", "i", "Intro")}</p>`);
	assert.equal(pageOf("[r](Page.md#degraded-mode-rules)"), `<p>${link("Page", "r", "Degraded-moderules")}</p>`);
	assert.equal(pageOf("[u](Page.md#Use%20of%20code)"), `<p>${link("Page", "u", "Useofcode")}</p>`);
	assert.equal(
		pageOf("[[#Local Heading]] [l](#local-heading)"),
		`<p>${localLink("LocalHeading", "Local Heading")} ${localLink("LocalHeading", "l")}</p>`,
	);
});

test("a link that cannot be kept is reported, and its text is published", () => {
	const cases: [markdown: string, page: string, problem: string][] = [
		["[[Ghost|my *draft*]]", "<p>my <em>draft</em></p>", "target-not-in-vault: Ghost|my *draft*"],
		["[x](data.xyz)", "<p>x</p>", "target-not-in-vault: data.xyz"],
		["[[Page#Gone]]", `<p>${link("Page", "Page > Gone")}</p>`, "heading-not-found: Gone"],
		["[f](#nope)", "<p>f</p>", "heading-not-found: nope"],
		["[[Page#^b1]]", `<p>${link("Page")}</p>`, "block-ref-dropped: Page#^b1"],
	];
	for (const [markdown, page, problem] of cases) {
		assert.deepEqual(render(markdown), { page, problems: [problem], lost: [] });
	}
});

test("a file name is not an address in Moldova", () => {
	assert.equal(
		pageOf("See README.md, run.sh and example.com"),
		`<p>See README.md, run.sh and <a href="http://example.com">example.com</a></p>`,
	);
});

test("a footnote stays as text, however short it is", () => {
	const markdown = "Text[^1] and `[^2]: code`.\n\n[^1]: word\n\n- [^long note]: https://example.com\n";
	const page =
		"<p>Text[^1] and <code>[^2]: code</code>.</p><p>[^1]: word</p>" +
		'<ul><li><p>[^long note]: <a href="https://example.com">https://example.com</a></p></li></ul>';
	assert.deepEqual(render(markdown), { page, problems: [], lost: [] });
});

test("three brackets are not a link", () => {
	assert.equal(pageOf("[[[Page]]] [[[1, 2], [3]]]"), "<p>[[[Page]]] [[[1, 2], [3]]]</p>");
});

// -- Images and embeds --------------------------------------------------------------

test("an image stays where it is in the text, a table, a list or a callout", () => {
	assert.equal(pageOf("![[img.png]] mid ![x](img.png) end"), `<p>${image("img.png")} mid ${image("img.png")} end</p>`);
	assert.equal(pageOf("| a |\n|---|\n| b ![[img.png]] |"), table(["a"], [`b ${image("img.png")}`]));
	assert.equal(pageOf("- a ![[img.png]]"), `<ul><li><p>a ${image("img.png")}</p></li></ul>`);
	assert.equal(pageOf("> [!note] T\n> a ![[img.png]] b"), macro("note", "T", `<p>a ${image("img.png")} b</p>`));
	assert.equal(pageOf("![alt](my%20image%20(1).png)"), `<p>${image("my image (1).png")}</p>`);
});

test("an image costs the page none of the text around the next one", () => {
	assert.equal(
		pageOf("before ![[img.png]] after\n\nnext\n\n![](https://example.com/i.png)"),
		`<p>before ${image("img.png")} after</p><p>next</p>` +
			`<p><ac:image><ri:url ri:value="https://example.com/i.png" /></ac:image></p>`,
	);
});

test("an image or a line break after a link or a formula stays", () => {
	const link = pageOf("[[Page]]").slice("<p>".length, -"</p>".length);
	assert.equal(pageOf("See [[Page]] and ![[img.png]]"), `<p>See ${link} and ${image("img.png")}</p>`);
	assert.equal(pageOf("$x$ is ![[img.png]] here"), `<p>${maths("x")} is ${image("img.png")} here</p>`);
	assert.equal(pageOf("See [[Page]] now  \nand then"), `<p>See ${link} now<br />and then</p>`);
});

test("an image has the width that its author gave it", () => {
	const wide = (width: number) => `<ac:image ac:width="${width}"><ri:attachment ri:filename="img.png" /></ac:image>`;
	assert.equal(
		pageOf("![[img.png|300]] ![[img.png|alt|200x100]] ![alt|50](img.png)"),
		`<p>${wide(300)} ${wide(200)} ${wide(50)}</p>`,
	);
});

test("an image in a link is published without the link", () => {
	assert.equal(pageOf("[![b](img.png)](https://example.com)"), `<p>${image("img.png")}</p>`);
});

test("an image in code is code", () => {
	assert.equal(
		pageOf("Write `![[img.png]]` or `![a](b.png)`.\n\n```\n![[img.png]]\n```"),
		`<p>Write <code>![[img.png]]</code> or <code>![a](b.png)</code>.</p>${code("![[img.png]]")}`,
	);
});

test("an image that is not in the vault is reported", () => {
	assert.deepEqual(render("![[gone.png]] ![x](gone.png)"), {
		page: "<p>gone.png x</p>",
		problems: ["image-not-found: gone.png", "image-not-found: gone.png"],
		lost: [],
	});
});

test("an embedded note becomes a link to it, and is reported once", () => {
	assert.deepEqual(render("![[Page]] ![[doc.pdf]]"), {
		page: `<p>${link("Page")} doc.pdf</p>`,
		problems: ["embed-not-supported: Page", "target-not-in-vault: doc.pdf"],
		lost: [],
	});
});

// -- Maths --------------------------------------------------------------------------

test("maths is told from money", () => {
	assert.equal(pageOf("$10^{-6}$ and $x[i](t)$"), `<p>${maths("10^{-6}")} and ${maths("x[i](t)")}</p>`);
	assert.equal(pageOf("$5k-$10k, $1.5M/$2M, $50 + $20"), "<p>$5k-$10k, $1.5M/$2M, $50 + $20</p>");
});

test("block maths works in the text, a list, a quote and a table", () => {
	assert.equal(pageOf("$$\na\n$$"), mathsBlock("a"));
	assert.equal(pageOf("text $$x$$ more"), `<p>text</p>${mathsBlock("x")}<p>more</p>`);
	assert.equal(
		pageOf("- item\n  $$\n  a=b\n  $$\n- next"),
		`<ul><li><p>item</p>${mathsBlock("a=b")}</li><li><p>next</p></li></ul>`,
	);
	assert.equal(pageOf("> $$\n> x = y\n> $$\n> tail"), `<blockquote>${mathsBlock("x = y")}<p>tail</p></blockquote>`);
	assert.match(pageOf("| a |\n|---|\n| $$x^2$$ |"), /<td><ac:structured-macro ac:name="mathblock">.*x\^2/);
	assert.equal(pageOf("$$\n  a\n\n  b\n$$"), mathsBlock("a\n\n  b"));
	assert.equal(pageOf("$$\n$$"), mathsBlock(""));
	assert.equal(pageOf("Then $$ one.\n\nAnd $$ two."), "<p>Then $$ one.</p><p>And $$ two.</p>");
});

test("without the maths app, maths is shown as code", () => {
	const fallback = { latexRendering: "fallback" } as const;
	assert.equal(
		pageOf("Given $x^2$:\n\n$$E = mc^2$$", fallback),
		`<p>Given <code>x^2</code>:</p>${code("E = mc^2", "latex")}`,
	);
	assert.equal(pageOf("$x$"), `<p>${maths("x")}</p>`, "the choice must not outlast its page");
});

// -- Text and tables ------------------------------------------------------------------

test("inline HTML works in pairs only", () => {
	assert.equal(pageOf("H<sub>2</sub>O<br>z"), "<p>H<sub>2</sub>O<br />z</p>");
	assert.equal(pageOf("<b>a [x](https://example.com) c</b>"), `<p><b>a <a href="https://example.com">x</a> c</b></p>`);
	assert.equal(pageOf("List<b> and Map<i>"), "<p>List&lt;b&gt; and Map&lt;i&gt;</p>");
	assert.equal(pageOf("`<br>`"), "<p><code>&lt;br&gt;</code></p>");
});

test("a highlight needs text at both edges, and cannot cross a tag", () => {
	const marked = (body: string) => `<span style="background-color: rgb(255,248,179)">${body}</span>`;
	assert.equal(pageOf("==a== ==see [[Page]]=="), `<p>${marked("a")} ${marked(`see ${link("Page")}`)}</p>`);
	assert.equal(pageOf("a == b == c"), "<p>a == b == c</p>");
	assert.equal(pageOf("==a <b>b== c</b>"), `<p>${marked("a &lt;b&gt;b")} c&lt;/b&gt;</p>`);
});

test("a comparison in a table cell is not a quote", () => {
	assert.equal(
		pageOf("| a | b |\n|---|---|\n| >= 0.95 | > 3 |\n| $|x| > 3$ | c > d |"),
		table(["a", "b"], ["&gt;= 0.95", "&gt; 3"], [maths("|x| &gt; 3"), "c &gt; d"]),
	);
});

test("what comes after a table is read as it is anywhere else", () => {
	const text = "**one\ntwo** three\n\n\n- a\n  b\n\n\nend";
	const page = "<p><strong>one</strong><br /><strong>two</strong> three</p><ul><li><p>a<br />b</p></li></ul><p>end</p>";
	assert.equal(pageOf(text), page);
	assert.equal(pageOf(`| a |\n|---|\n| b |\n\n${text}`), table(["a"], ["b"]) + page);
	assert.equal(pageOf("| a |\n|---|\n| b |\n> c | d"), `${table(["a"], ["b"])}<blockquote><p>c | d</p></blockquote>`);
});

test("a cell holds text, whatever it starts with", () => {
	assert.equal(
		pageOf("| a | b |\n|---|:-:|\n| 2. Test | - |\n| - none | # 1 |\n| --- | *c* -1 |"),
		table(["a", "b"], ["2. Test", "-"], ["- none", "# 1"], ["---", "<em>c</em> -1"]),
	);
});

test("a list keeps the tables, headings and rules in it", () => {
	assert.equal(
		pageOf("- a\n\n  | h | i |\n  |---|---|\n  | [[Page]] | > 2 |\n\n  after\n- b"),
		`<ul><li><p>a</p>${table(["h", "i"], [link("Page"), "&gt; 2"])}<p>after</p></li><li><p>b</p></li></ul>`,
	);
	assert.equal(
		pageOf("1. a\n\t- ## Deep `x`\n\t  text\n2. b\n\n   ---\n   c"),
		"<ol><li><p>a</p><ul><li><h2>Deep <code>x</code></h2><p>text</p></li></ul></li>" +
			"<li><p>b</p><hr /><p>c</p></li></ol>",
	);
	assert.equal(pageOf("1. - - -\n\n   a"), "<ol><li><hr /><p>a</p></li></ol>");
	assert.equal(pageOf("- a\n  > # H\n\n  b"), "<ul><li><p>a</p><blockquote><h1>H</h1></blockquote><p>b</p></li></ul>");
});

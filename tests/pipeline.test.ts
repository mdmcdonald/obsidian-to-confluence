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
	assert.equal(pageOf("~~~\n<!-- x -->\n~~~"), code("<!-- x -->"));
	assert.equal(pageOf("    echo [[Page]] ```"), code("echo [[Page]] ```"));
	assert.equal(pageOf("- Use `[ ]` or `[x]`"), "<ul><li><p>Use <code>[ ]</code> or <code>[x]</code></p></li></ul>");
	assert.equal(pageOf("```a `$x$` b"), "<p>```a <code>$x$</code> b</p>", "not the start of a block");
});

test("a block in Confluence Cloud's page format is code like any other", () => {
	const panel = `{"type":"panel","attrs":{"panelType":"info"},"content":[]}`;
	assert.equal(render("```adf\n" + panel + "\n```").page, code(panel, "json"));
	assert.equal(render("~~~ adf \n" + panel + "\n~~~").page, code(panel, "json"));
	assert.equal(
		render("- a\n\n  ```adf\n  " + panel + "\n  ```").page,
		`<ul><li><p>a</p>${code(panel, "json")}</li></ul>`,
	);
	assert.deepEqual(render("```adf\n" + panel + "\n```").lost, []);
	assert.equal(render("```adfx\nadf\n```").page, code("adf", "adfx"));
});

test("bold and other formatting goes on across code", () => {
	assert.equal(pageOf("**see `x` now**"), "<p><strong>see <code>x</code> now</strong></p>");
	assert.equal(
		pageOf("*`a` b* ***`c`***"),
		"<p><em><code>a</code> b</em> <em><strong><code>c</code></strong></em></p>",
	);
	assert.equal(
		pageOf("- **`a` or\n  `b` c**"),
		"<ul><li><p><strong><code>a</code> or</strong><br /><strong><code>b</code> c</strong></p></li></ul>",
	);
	assert.equal(pageOf("# Use of `code`"), "<h1>Use of <code>code</code></h1>");
	assert.equal(pageOf("a `x\n  y` b `` `z` ``"), "<p>a <code>x y</code> b <code>`z`</code></p>");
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
	assert.equal(
		pageOf("**See:**[[Page]] **Type:**`a`"),
		`<p><strong>See:</strong>${link("Page")} <strong>Type:</strong><code>a</code></p>`,
	);
	const address = `<a href="https://e.com/a">https://e.com/a</a>`;
	assert.equal(
		pageOf("https://e.com/a[[Page]] (https://e.com/a`x`)"),
		`<p>${address}${link("Page")} (${address}<code>x</code>)</p>`,
	);
});

test("escaped formatting is shown as it is", () => {
	assert.equal(
		pageOf("\\<b>x\\</b> &lt;br&gt; \\==a== \\\\<b>c</b>"),
		"<p>&lt;b&gt;x&lt;/b&gt; &lt;br&gt; ==a== \\<b>c</b></p>",
	);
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

test("a comment in a quote or a callout's title is not published", () => {
	assert.equal(pageOf("> [!note] Title %%secret%%\n> body"), macro("note", "Title", "<p>body</p>"));
	assert.equal(pageOf("> [!note] Title <!-- secret -->\n> body"), macro("note", "Title", "<p>body</p>"));
	assert.equal(pageOf("> [!tip] A %%x\n> secret%%\n> body"), macro("tip", "A", "<p>body</p>"));
	assert.equal(pageOf("> a\n>\n> %%\n> > secret\n> %%\n>\n> b"), "<blockquote><p>a</p><p>b</p></blockquote>");
	assert.equal(pageOf("> - %%x%%\n>\n>   a"), "<blockquote><ul><li><p>a</p></li></ul></blockquote>");
});

test("a link in a comment is not reported", () => {
	assert.equal(pageOf("keep %%[[Secret]] <!-- ![[gone.png]] -->%% end"), "<p>keep  end</p>");
});

test("a comment ends at its end, whatever code starts in it", () => {
	assert.equal(pageOf("%%\nAsk about the `config\n%%\nThe `x` option"), "<p>The <code>x</code> option</p>");
	assert.equal(pageOf("a %%use ` here%% b `code` c"), "<p>a  b <code>code</code> c</p>");
	assert.equal(pageOf("<!--\n```\nsecret\n-->\nafter"), "<p>after</p>");
	assert.equal(pageOf("%%\n```\nsecret\n``` %%\nafter `x`"), "<p>after <code>x</code></p>");
	assert.equal(pageOf("%%\nprice $$\n%%\na\n\n$$\nx\n$$"), `<p>a</p>${mathsBlock("x")}`);
});

test("a comment without an end hides the rest of what it is in, as in Obsidian, and is reported", () => {
	const open = (markdown: string, page: string, comment: string) =>
		assert.deepEqual(render(markdown), { page, problems: [`comment-not-closed: ${comment}`], lost: [] });
	open("a\n\n%%\nsecret\n\n# more", "<p>a</p>", "%% secret # more");
	open("a\n\n<!-- secret\n\nmore", "<p>a</p>", "<!-- secret more");
	open("> a\n> %%\n> secret\n\nafter", "<blockquote><p>a</p></blockquote><p>after</p>", "%% > secret");
	open("- %%todo\n- b\n\n%%\nx\n%%\nend", "<ul><li></li><li><p>b</p></li></ul><p>end</p>", "%%todo");
});

test("one percent sign too many does not turn the other comments inside out", () => {
	assert.equal(pageOf("At 100%% now\n\nPublic\n\n%%\nsecret\n%%\n\nend"), "<p>At 100%% now</p><p>Public</p><p>end</p>");
});

test("what only the editor shows as a comment is not published either", () => {
	assert.equal(pageOf("Text %%todo\n\nabout the price%% end"), "<p>Text  end</p>");
	assert.equal(pageOf("- item\n  %%\n- secret\n  %%\n- next"), "<ul><li><p>item</p></li><li><p>next</p></li></ul>");
	assert.equal(pageOf("- item <!-- a\n- secret\n--> b"), "<ul><li><p>item  b</p></li></ul>");
});

test("what follows a comment is read as if the comment was not there", () => {
	assert.equal(pageOf("%%\n`x\n%%\n`%%a%%` b %%c%%"), "<p><code>%%a%%</code> b</p>");
	assert.match(pageOf("%%\n- x\n%%\n\n    %%a%%"), /CDATA\[%%a%%\]/);
	assert.equal(pageOf("- %%\n  - x\n\n  %%\n\n    %%y\n    %%\n- b"), "<ul><li></li><li><p>b</p></li></ul>");
	const nested = ["- a", "\t1. b", "", "\t\t%%x", "", "\t\t- y", "\t\t%%", "", "\t2. c", "", "\t\t%%z", "\t\t%%"];
	const page = "<ul><li><p>a</p><ol><li><p>b</p></li><li><p>c</p></li></ol></li></ul>";
	assert.equal(pageOf(nested.join("\n")), page);
	assert.equal(pageOf(nested.map((line) => `> ${line}`).join("\n")), `<blockquote>${page}</blockquote>`);
});

test("bold text stays bold when a comment ends it", () => {
	assert.equal(pageOf("**Decision %%pending%%** x"), "<p><strong>Decision</strong> x</p>");
	assert.equal(pageOf("x %%a%%**bold** y"), "<p>x <strong>bold</strong> y</p>");
});

test("a percent sign in code or maths does not start or end a comment", () => {
	assert.equal(pageOf("$$\n%% tex\ny\n$$\n\nend"), `${mathsBlock("%% tex\ny")}<p>end</p>`);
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

test("a quote can be indented, in a list and outside one", () => {
	const quotes = "<blockquote><p>a</p><blockquote><p>b</p></blockquote></blockquote>";
	assert.equal(pageOf("  > a\n  >   > b"), quotes);
	assert.equal(pageOf("- x\n\n     > a\n     >   > b"), `<ul><li><p>x</p>${quotes}</li></ul>`);
	assert.equal(pageOf("  > a\n  >\n  >   - b"), "<blockquote><p>a</p><ul><li><p>b</p></li></ul></blockquote>");
	assert.equal(pageOf(">  >  >  >  > x"), `${"<blockquote>".repeat(5)}<p>x</p>${"</blockquote>".repeat(5)}`);
});

test("a quote can start on the line below its list marker", () => {
	assert.equal(
		pageOf("- \n\t> [!note] T\n\t> body\n- b"),
		`<ul><li>${macro("note", "T", "<p>body</p>")}</li><li><p>b</p></li></ul>`,
	);
	assert.equal(
		pageOf("1.\n\t> quote\n\n\tmore\n2. b"),
		"<ol><li><blockquote><p>quote</p></blockquote><p>more</p></li><li><p>b</p></li></ol>",
	);
	assert.equal(pageOf("- \n> quote"), "<ul><li></li></ul><blockquote><p>quote</p></blockquote>");
});

test("a quote stays in its list item when the marker has a line of its own", () => {
	assert.equal(
		pageOf("1.\n   text\n   > quote\n2. next"),
		"<ol><li><p>text</p><blockquote><p>quote</p></blockquote></li><li><p>next</p></li></ol>",
	);
	assert.equal(
		pageOf("-\n  text\n\n  > quote\n\n  more\n- next"),
		"<ul><li><p>text</p><blockquote><p>quote</p></blockquote><p>more</p></li><li><p>next</p></li></ul>",
	);
});

test("a quote stays in its list item when a tab follows the marker", () => {
	const quote = "<blockquote><p>quote</p></blockquote>";
	for (const indent of ["    ", "\t"]) {
		const page = `<ol><li><p>a</p>${quote}</li><li><p>b</p></li></ol>`;
		assert.equal(pageOf(`1.\ta\n${indent}> quote\n2.\tb`), page);
		assert.equal(
			pageOf(`- x\n    -\ta\n    ${indent}> quote\n    -\tb`),
			`<ul><li><p>x</p><ul><li><p>a</p>${quote}</li><li><p>b</p></li></ul></li></ul>`,
		);
	}
	const nested = "<ul><li><p>c</p><ul><li><p>d</p></li></ul></li></ul>";
	assert.equal(
		pageOf("1. a\n\t> - c\n\t> \t- d\n2. b"),
		`<ol><li><p>a</p><blockquote>${nested}</blockquote></li><li><p>b</p></li></ol>`,
	);
	assert.equal(
		pageOf("-\ta\n\n       > b\n       >\n       >    c"),
		"<ul><li><p>a</p><blockquote><p>b</p><p>c</p></blockquote></li></ul>",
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
	assert.equal(pageOf("[`npm` x](https://example.com)"), `<p><a href="https://example.com"><code>npm</code> x</a></p>`);
	assert.equal(pageOf("[a $x$ b](https://example.com)"), `<p><a href="https://example.com">a x b</a></p>`);
	assert.equal(pageOf("[a]: https://example.com\n\n[a]"), `<p><a href="https://example.com">a</a></p>`);
	assert.equal(
		pageOf("[t](https://e.com/x?$filter=a&$top=5) https://e.com/$a$"),
		`<p><a href="https://e.com/x?$filter=a&amp;$top=5">t</a> <a href="https://e.com/$a$">https://e.com/$a$</a></p>`,
	);
});

test("a link can have its address on another line", () => {
	assert.equal(
		pageOf('[a][r], [`R`][r], [r][] and [r]\n\n[r]: Other.md#my-heading "Title"'),
		`<p>${["a", "R", "r"].map((text) => link("Other", text, "MyHeading")).join(", ")} and ${link("Other", "r", "MyHeading")}</p>`,
	);
	assert.equal(pageOf("![alt][i]\n\n[i]: <my image (1).png>"), `<p>${image("my image (1).png")}</p>`);
	assert.equal(
		pageOf("![alt][i]\n\n[i]: https://e.com/a.png"),
		`<p><ac:image><ri:url ri:value="https://e.com/a.png" /></ac:image></p>`,
	);
	assert.deepEqual(render("[a][r]\n\n[r]: Gone.md"), {
		page: "<p>a</p>",
		problems: ["target-not-in-vault: Gone.md"],
		lost: [],
	});
});

test("a link in a table or a heading of a list can have its address on another line", () => {
	assert.equal(
		pageOf("| a |\n|---|\n| [docs][d], [d] |\n\n[d]: https://example.com/d"),
		table(["a"], ['<a href="https://example.com/d">docs</a>, <a href="https://example.com/d">d</a>']),
	);
	assert.equal(
		pageOf("- # [RFC 1]\n\n[RFC 1]: https://example.com/1 'title'"),
		'<ul><li><h1><a href="https://example.com/1">RFC 1</a></h1></li></ul>',
	);
	assert.equal(
		pageOf("[`npm`] [x][`y`]\n\n[`npm`]: https://example.com/n\n[`y`]: https://example.com/y"),
		'<p><a href="https://example.com/n"><code>npm</code></a> <a href="https://example.com/y">x</a></p>',
	);
});

test("an address ends before the code, link or image that touches it", () => {
	const to = (address: string, href = address) => `<a href="${href}">${address}</a>`;
	assert.equal(
		pageOf("github.com/org/`repo` www.example.com/`a` ftp://example.com/`b` HTTPS://example.com/`c`"),
		`<p>${to("github.com/org/", "http://github.com/org/")}<code>repo</code> ` +
			`${to("www.example.com/", "http://www.example.com/")}<code>a</code> ` +
			`${to("ftp://example.com/")}<code>b</code> ${to("HTTPS://example.com/")}<code>c</code></p>`,
	);
	assert.equal(
		pageOf("**https://example.com/a**`x` https://example.com/[[Page]] v1.2`x`"),
		`<p>${to("https://example.com/a")}<code>x</code> ` +
			`${to("https://example.com/")}${link("Page")} v1.2<code>x</code></p>`,
	);
	assert.equal(
		pageOf("~~https://example.com/a[[Page]]~~ **https://example.com.**`x`"),
		`<p>${to("https://example.com/a")}<span style="text-decoration: line-through;">${link("Page")}</span> ` +
			`${to("https://example.com")}<strong>.</strong><code>x</code></p>`,
	);
	assert.match(pageOf("|a|\n|---|\n|https://example.com/a`x`|"), /example\.com\/a<\/a><code>x<\/code><\/p><\/td>/);
	assert.equal(pageOf("[a](https://example.com/`x`)"), '<p><a href="https://example.com/x">a</a></p>');
});

test("a link whose address does not work in Confluence becomes text, and is reported", () => {
	const dead = (markdown: string, page: string, address: string) =>
		assert.deepEqual(render(markdown), { page, problems: [`address-not-supported: ${address}`], lost: [] });
	dead("see [a](obsidian://open?vault=x)", "<p>see a</p>", "a");
	dead("| <zotero://x> |\n|---|", table(["zotero://x"]), "zotero://x");
	dead("[w](file:///C:/x.txt)", "<p>w</p>", "file:///C:/x.txt");
	assert.equal(pageOf("see //files.example.com/share now"), "<p>see //files.example.com/share now</p>");
	assert.equal(
		pageOf("[a](tel:123) [b](//example.com/x)"),
		'<p><a href="tel:123">a</a> <a href="//example.com/x">b</a></p>',
	);
});

test("what follows a link that does not work in Confluence stays on the page", () => {
	const web = '<a href="https://example.com/">https://example.com/</a>';
	assert.equal(
		render("see [a](obsidian://open?vault=x) or https://example.com/ and\n[b]() then ![[img.png]] **c**").page,
		`<p>see a or ${web} and<br />b then ${image("img.png")} <strong>c</strong></p>`,
	);
	assert.equal(
		render("**see [a](zotero://x)** first\n**[b](zotero://x) c [Page](Page.md)**").page,
		`<p><strong>see a</strong> first<br /><strong>b c </strong><strong>${link("Page")}</strong></p>`,
	);
});

test("a link to a heading uses the heading's text, however the link writes it", () => {
	assert.equal(pageOf("[[Page#Intro]]"), `<p>${link("Page", "Page > Intro", "Intro")}</p>`);
	assert.equal(pageOf("[[Page#Chapter#Intro|i]]"), `<p>${link("Page", "i", "Intro")}</p>`);
	assert.equal(pageOf("[i](Page.md#Chapter#Intro)"), `<p>${link("Page", "i", "Intro")}</p>`);
	assert.equal(pageOf("[r](Page.md#degraded-mode-rules)"), `<p>${link("Page", "r", "Degraded-moderules")}</p>`);
	assert.equal(pageOf("[u](Page.md#Use%20of%20code)"), `<p>${link("Page", "u", "Useofcode")}</p>`);
	assert.equal(pageOf("`x` [[Page#Use of `code`|u]]"), `<p><code>x</code> ${link("Page", "u", "Useofcode")}</p>`);
	assert.deepEqual(render("`x` [[Page#Intro `y`|i]]").problems, ["heading-not-found: Intro `y`"]);
	assert.equal(pageOf("[[#Local `Heading`|l]]"), pageOf("[[#Local Heading|l]]"));
	assert.equal(
		pageOf("[[Other#C++|c]] [c](Other.md#c)"),
		`<p>${link("Other", "c", "C++")} ${link("Other", "c", "C")}</p>`,
	);
	for (const target of ["[[Other#C#|c]]", "[c](Other.md#C#)", "[c](Other.md#C%23)"]) {
		assert.equal(pageOf(target), `<p>${link("Other", "c", "C#")}</p>`);
	}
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
		["[x](Page.md#^b1)", `<p>${link("Page", "x")}</p>`, "block-ref-dropped: Page.md#^b1"],
		["[x](Page.md#%5Eb1)", `<p>${link("Page", "x")}</p>`, "block-ref-dropped: Page.md#%5Eb1"],
		["[x](#^b1)", "<p>x</p>", "block-ref-dropped: #^b1"],
		["[x](Ghost.md#^b1)", "<p>x</p>", "target-not-in-vault: Ghost.md#^b1"],
	];
	for (const [markdown, page, problem] of cases) {
		assert.deepEqual(render(markdown), { page, problems: [problem], lost: [] });
	}
});

test("a Markdown link can have a title in brackets, or one with quotes in it", () => {
	assert.equal(
		pageOf('[a](Page.md (title)) [b](Page.md "say \\"hi\\"")'),
		`<p>${link("Page", "a")} ${link("Page", "b")}</p>`,
	);
});

test("a report shows a link as its author wrote it", () => {
	const { problems } = render("[[Gone|the $x$]] and [[`Gone`]]");
	assert.deepEqual(problems, ["target-not-in-vault: Gone|the x", "target-not-in-vault: `Gone`"]);
});

test("a file name is not an address in Moldova", () => {
	assert.equal(
		pageOf("See README.md, run.sh and example.com"),
		`<p>See README.md, run.sh and <a href="http://example.com">example.com</a></p>`,
	);
});

test("a footnote keeps its code", () => {
	assert.equal(
		pageOf("[^1]: `[[Page]]`\n\n[^2]: `%%time%%`"),
		"<p>[^1]: <code>[[Page]]</code></p><p>[^2]: <code>%%time%%</code></p>",
	);
});

test("a footnote stays as text, however short it is", () => {
	const markdown = "Text[^1] and `[^2]: code`.\n\n[^1]: word\n\n- [^long note]: https://example.com\n";
	const page =
		"<p>Text[^1] and <code>[^2]: code</code>.</p><p>[^1]: word</p>" +
		'<ul><li><p>[^long note]: <a href="https://example.com">https://example.com</a></p></li></ul>';
	assert.deepEqual(render(markdown), { page, problems: [], lost: [] });
});

test("brackets around a link, or around nothing, stay", () => {
	assert.equal(pageOf("[[ [[Page]] 50% ]] and x = [[]]"), `<p>[[ ${link("Page")} 50% ]] and x = [[]]</p>`);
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

test("an image, a page or a heading can be embedded in either form, with something after a #", () => {
	assert.equal(pageOf("![a](img.png#center) ![[img.png#center]]"), `<p>${image("img.png")} ${image("img.png")}</p>`);
	assert.equal(render("![a|300](img.png#center)").page, render("![[img.png#center|300]]").page);
	for (const [embed, target] of [
		["![x](Page.md#Intro)", "Page.md#Intro"],
		["![x](#Local%20Heading)", "#Local%20Heading"],
	]) {
		assert.deepEqual(render(embed).problems, [`embed-not-supported: ${target}`]);
		assert.equal(render(embed).page, pageOf(embed.slice(1)));
	}
});

test("an image in a link is published without the link", () => {
	assert.equal(pageOf("[![b](img.png)](https://example.com)"), `<p>${image("img.png")}</p>`);
	assert.equal(pageOf("[![[img.png]]](https://example.com)"), `<p>${image("img.png")}</p>`);
	assert.equal(pageOf("> [![b](img.png)](https://example.com)"), `<blockquote><p>${image("img.png")}</p></blockquote>`);
});

test("an image without an address is reported, and the note is published", () => {
	assert.deepEqual(render("a\n\n![]()\n\nb ![alt]( ) c"), {
		page: "<p>a</p><p>b alt c</p>",
		problems: ["image-not-found: ![]()", "image-not-found: ![alt]()"],
		lost: [],
	});
	const address = "\n\n[img]: https://example.com/b.png\n[ci]: https://example.com/ci";
	assert.equal(
		pageOf(`[![Build][img]][ci]${address}`),
		'<p><ac:image><ri:url ri:value="https://example.com/b.png" /></ac:image></p>',
	);
	assert.equal(pageOf(`![img]: text${address}`), "<p>![img]: text</p>");
	assert.equal(pageOf(`\\\\![img]${address}`), "<p>\\![img]</p>");
	assert.equal(
		pageOf("![a [b [c]] d](https://example.com/x.png)"),
		'<p>![a [b [c]] d](<a href="https://example.com/x.png">https://example.com/x.png</a>)</p>',
	);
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
	for (const text of ["$5k-$10k, $1.5M/$2M, $50 + $20", "rated $, $$ or $$$", "from $5 to $6"]) {
		assert.equal(pageOf(text), `<p>${text}</p>`);
	}
	assert.equal(pageOf("$a \\$ b$"), `<p>${maths("a \\$ b")}</p>`);
});

test("maths stays in its table cell", () => {
	assert.equal(pageOf("| Cost ($) | Price ($) |\n|---|---|\n| 5 | 6 |"), table(["Cost ($)", "Price ($)"], ["5", "6"]));
	assert.equal(pageOf("|a ($)|b|c ($)|\n|---|---|---|\n|1|2|3|"), table(["a ($)", "b", "c ($)"], ["1", "2", "3"]));
	assert.equal(
		pageOf("| a | b |\n|---|---|\n| $5 |$x$ |\n| $$ | y |\n| $$ | z |"),
		table(["a", "b"], ["$5", maths("x")], ["$$", "y"], ["$$", "z"]),
	);
	assert.equal(pageOf("| a | b |\n|---|---|\n| $|x|$ | $\\|y\\|$ |"), table(["a", "b"], [maths("|x|"), maths("|y|")]));
	assert.equal(pageOf("$P(A|B)$ | $P(B|A)$ | c"), `<p>${maths("P(A|B)")} | ${maths("P(B|A)")} | c</p>`, "no table");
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
	assert.equal(pageOf("$$\na\n\n    b\n$$"), mathsBlock("a\n\n    b"), "no indented code");
	for (const sign of ["+", "-", "1."]) {
		const formula = `a\n${sign} b`;
		const after = "`x` [[Page]]";
		assert.equal(pageOf(`$$\n${formula}\n$$\n\n    ${after}`), mathsBlock(formula) + code(after), "no list");
	}
	assert.equal(pageOf("$$\n- `a'\n- `b'\n$$\n\ntext"), `${mathsBlock("- `a'\n- `b'")}<p>text</p>`, "no code");
	assert.equal(pageOf("$$\nx\n\n    $$\n\n    [[Page]]"), mathsBlock("x") + code("[[Page]]"), "code after it");
	assert.equal(pageOf("1. $$\n\t- x\n\t$$\n2. b"), `<ol><li>${mathsBlock("- x")}</li><li><p>b</p></li></ol>`);
	assert.equal(pageOf("` a\n$$\n- b\n$$\nc `"), "<p><code>a $$ - b $$ c</code></p>");
	assert.equal(pageOf("$$\nx\n>= 0\n$$"), mathsBlock("x\n>= 0"), "no quote");
	assert.equal(pageOf("> $$\n> x\n> >= 0\n> $$"), `<blockquote>${mathsBlock("x\n>= 0")}</blockquote>`);
	assert.equal(
		pageOf("> $$\n> %% x\n>\n> y\n> $$\n\nend"),
		`<blockquote>${mathsBlock("%% x\n\ny")}</blockquote><p>end</p>`,
	);
	const inList = "1. $$\n    - x\n\n    y\n    $$\n\n    a %% b %%";
	const list = `<ol><li>${mathsBlock("- x\n\n y")}<p>a</p></li></ol>`;
	assert.equal(pageOf(inList), list, "the text after it is not code");
	assert.equal(pageOf(inList.replace(/^/gm, "> ")), `<blockquote>${list}</blockquote>`);
	const next = "\n\n$$\nz\n$$";
	assert.equal(pageOf((inList + next).replace(/^/gm, "> ")), `<blockquote>${list}${mathsBlock("z")}</blockquote>`);
	assert.equal(pageOf("    kill $$\n\n    echo $$"), code("kill $$\n\necho $$"));
	assert.equal(pageOf("$$\n$$"), mathsBlock(""));
	assert.equal(pageOf("Then $$ one.\n\nAnd $$ two."), "<p>Then $$ one.</p><p>And $$ two.</p>");
});

test("block maths in a quote does not reach out of it", () => {
	const after = `${mathsBlock("a")}<p>between</p>${mathsBlock("b\n> c")}`;
	const rest = "\n\n$$\na\n$$\n\nbetween\n\n$$\nb\n> c\n$$";
	assert.equal(pageOf(`> $$\n> x\n>\n> y\n> $$${rest}`), `<blockquote>${mathsBlock("x\n\ny")}</blockquote>${after}`);
	assert.equal(pageOf(`> [!note] T\n> $$x$$${rest}`), `${macro("note", "T", mathsBlock("x"))}${after}`);
	assert.equal(pageOf(`> Rated $$${rest}`), `<blockquote><p>Rated $$</p></blockquote>${after}`);
	assert.equal(pageOf(`Rated $$${rest}`), `<p>Rated $$</p>${after}`);
});

test("two dollar signs as a price do not take in the next list item", () => {
	assert.equal(
		pageOf("- Sushi: $$\n- Pizza: $$\n\n- $$a\n  - b$$"),
		`<ul><li><p>Sushi: $$</p></li><li><p>Pizza: $$</p></li><li>${mathsBlock("a\n- b")}</li></ul>`,
	);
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
	assert.equal(
		pageOf(`| a |\n|---|\n| b |\n\n$x$\n\n$$\ny\n$$\n\n${text}`),
		`${table(["a"], ["b"])}<p>${maths("x")}</p>${mathsBlock("y")}${page}`,
	);
	assert.equal(pageOf("| a |\n|---|\n| b |\n> c | d"), `${table(["a"], ["b"])}<blockquote><p>c | d</p></blockquote>`);
});

test("a cell holds text, whatever it starts with", () => {
	assert.equal(
		pageOf("| a | b |\n|---|:-:|\n| 2. Test | - |\n| - none | # 1 |\n| --- | *c* -1 |"),
		table(["a", "b"], ["2. Test", "-"], ["- none", "# 1"], ["---", "<em>c</em> -1"]),
	);
	const cells = ["1)", "2.", "#", "***", "```", "~~~", "+", "---", "- - -"];
	const rows = cells.map((cell) => `|${cell}|x|\n`).join("");
	assert.equal(pageOf(`|a|b|\n|-|-|\n${rows}`), table(["a", "b"], ...cells.map((cell) => [cell, "x"])));
});

test("a line of a formula in a quote is not a quote in that quote", () => {
	assert.equal(
		pageOf("> $$x\n> > 0$$ a\n> > \t`b` %% c %%"),
		`<blockquote>${mathsBlock("x\n> 0")}<p>a</p><blockquote>${code("`b` %% c %%")}</blockquote></blockquote>`,
	);
});

test("two prices with dollar signs in a quote do not make a formula of the text between them", () => {
	assert.equal(
		pageOf("> Lunch is $$ per head\n>\n> 1. Dinner is $$ per head\n>\n>     Booked %% ask first %% for six"),
		"<blockquote><p>Lunch is $$ per head</p><ol><li><p>Dinner is $$ per head</p><p>Booked  for six</p></li></ol></blockquote>",
	);
});

test("a table whose header has a cell too few is a table like any other", () => {
	assert.equal(pageOf("|a|\n|-|-|\n|1)|x|"), table(["a"], ["1)", "x"]));
	assert.equal(pageOf("a |\n-|-\n`b` | c\nd | e"), table(["a"], ["<code>b</code>", "c"], ["d", "e"]));
	assert.equal(pageOf("text\na |\n-|-\n1 | 2\ntext"), `<p>text</p>${table(["a"], ["1", "2"])}<p>text</p>`);
	assert.equal(pageOf("- |a|\n|-|-|-|\ntext"), "<ul><li><p>|a|<br />|-|-|-|<br />text</p></li></ul>", "no table");
	const after = "<p>text<br />goes on</p><ul><li><p>b</p></li><li></li><li><p>c</p></li></ul>";
	assert.equal(pageOf("| a |\n|---|---|\n| 1 | 2 |\n\ntext\ngoes on\n\n- b\n-\n- c"), table(["a"], ["1", "2"]) + after);
	const rows = Array.from({ length: 20 }, () => ["b", "c"]);
	const long = `| a |\n|---|---|\n${"| b | c |\n".repeat(rows.length)}`;
	assert.equal(pageOf(`${long}\n    [[Page]]`), table(["a"], ...rows) + code("[[Page]]"), "a long one");
});

test("the library says where a table starts, and Markdown where it ends", () => {
	const ticks = "Use ` or | or `` here";
	assert.equal(pageOf(`Key | ${ticks}\n--- | ---\n|x|+|\n|y|z|`), table(["Key", ticks], ["x", "+"], ["y", "z"]));
	assert.equal(pageOf("a|b\n---\u00a0|---\nc|d"), "<p>a|b<br />---\u00a0|---<br />c|d</p>");
	const list = `<ul><li><p>item</p>${table(["a"])}</li></ul>`;
	assert.equal(pageOf("- item\n\n  | a |\n  |---|---|\n| b | c |"), `${list}<p>| b | c |</p>`);
	const code4 = code("code | [[Page]]");
	assert.equal(pageOf("| a |\n|---|---|\n| b | c |\n    code | [[Page]]"), table(["a"], ["b", "c"]) + code4);
});

test("a row need not start with a bar", () => {
	assert.equal(
		pageOf("a | b\n--|--\none | two\n> 3 | 4"),
		table(["a", "b"], ["one", "two"]) + "<blockquote><p>3 | 4</p></blockquote>",
	);
	assert.equal(pageOf("- a | b\n  --|--\n  one | 1)"), `<ul><li>${table(["a", "b"], ["one", "1)"])}</li></ul>`);
});

test("a bar in the code of a table is part of the code", () => {
	assert.equal(
		pageOf("| a | b |\n|---|---|\n| `x\\|y` | `|` and `E[|z|]` |"),
		table(["a", "b"], ["<code>x|y</code>", "<code>|</code> and <code>E[|z|]</code>"]),
	);
});

test("a column of numbers is aligned to the right, also when they are code", () => {
	const right = (tag: string, text: string) => `<${tag} style="text-align: right"><p>${text}</p></${tag}>`;
	assert.equal(
		pageOf("| a | b |\n|---|---|\n| `1` | > 3 |\n| `2` | >= 4 |"),
		`<table class="default"><tbody><tr>${right("th", "a")}${right("th", "b")}</tr>` +
			`<tr>${right("td", "<code>1</code>")}${right("td", "&gt; 3")}</tr>` +
			`<tr>${right("td", "<code>2</code>")}${right("td", "&gt;= 4")}</tr></tbody></table>`,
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

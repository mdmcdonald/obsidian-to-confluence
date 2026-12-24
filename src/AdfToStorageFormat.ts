/**
 * Converts Atlassian Document Format (ADF) JSON to Confluence storage format (XHTML).
 *
 * The @markdown-confluence/lib Publisher sends content as atlas_doc_format,
 * but many Confluence instances silently ignore it. This converter produces
 * the documented Confluence Data Center 9.2 storage (XHTML) format instead,
 * without needing to call any conversion endpoint.
 */

import { INLINE_TAGS } from "./plainText";
import {
	decodeBlock,
	decodeMark,
	INVISIBLE,
	METADATA_LANGUAGE,
	splitAtMarks,
	type Mark,
	type MetaField,
	type PageLink,
	type QuoteMark,
} from "./sentinels";

type AdfNode = any;

/** How LaTeX is shown (see StorageFormatOptions). */
export type LatexRendering = "appfire" | "fallback";

export interface StorageFormatOptions {
	/**
	 * How to render LaTeX. "appfire" emits the mathblock/mathinline macros (the
	 * default, correct when the LaTeX Math app is installed); "fallback" emits a
	 * `latex` code macro / inline `<code>` so the source stays readable on an
	 * instance without the app, where the macros would render as error boxes.
	 */
	latexRendering?: LatexRendering;
	/** Attachment id → file name. Leave it out before anything has been uploaded, as in a dry run. */
	fileNames?: ReadonlyMap<string, string>;
}

/** What every part of one page is converted with. */
type PageContext = StorageFormatOptions & Required<Pick<StorageFormatOptions, "latexRendering">>;

// Obsidian highlight ==text==. Confluence DC has no native highlight feature or
// macro (Cloud-only), so we emit a best-effort inline span. background-color on
// a span renders in DC but is undocumented and may be normalised/stripped on a
// later editor round-trip; rgb() matches what Confluence's editor itself emits.
// rgb(255,248,179) == #fff8b3, an Obsidian-yellow.
const HIGHLIGHT_OPEN = `<span style="background-color: rgb(255,248,179)">`;
const HIGHLIGHT_CLOSE = `</span>`;

/** Characters that XML has no way to write. One of them makes Confluence refuse the whole page. */
const NOT_IN_XML =
	/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function escapeHtml(text: string): string {
	return text
		.replace(NOT_IN_XML, "")
		.split(INVISIBLE)
		.join("")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

// The parser (html:false) hands us inline HTML as literal text. Authors use it for line
// breaks in table cells and for technical notation, and it is valid in storage format.
// Only bare tags, not ones with attributes: "max<strong value>100" is prose.
const INLINE_TAG_OR_HIGHLIGHT = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\s*\/?>|==/g;

function convertChildren(node: AdfNode, context: PageContext): string {
	if (!node.content || !Array.isArray(node.content)) return "";
	return convertBlocks(node.content, context);
}

/** Convert siblings, and put quotes and callouts back together (see quoteBlocks.ts). */
function convertBlocks(nodes: AdfNode[], context: PageContext): string {
	const unclosed: string[] = [];
	let out = "";
	for (const node of nodes) {
		const mark = quoteMarkOf(node);
		if (mark === undefined) {
			const html = convertNode(node, context);
			// What is left of a comment, for example.
			if (html !== "<p></p>") out += html;
		} else if (mark.kind === "end") {
			out += unclosed.pop() ?? "";
		} else if (mark.kind === "quote") {
			out += "<blockquote>";
			unclosed.push("</blockquote>");
		} else {
			out += openMacro(mark.macro, mark.title);
			unclosed.push(MACRO_END);
		}
	}
	return out + unclosed.reverse().join("");
}

function quoteMarkOf(node: AdfNode): QuoteMark | undefined {
	if (node?.type !== "paragraph" || node.content?.length !== 1) return undefined;
	return decodeMark(node.content[0].text ?? "")?.quote;
}

/** Maths on lines of its own ends the paragraph it is in, and the text after it starts another. */
function convertParagraph(node: AdfNode, context: PageContext): string {
	const content: AdfNode[] = (node.content ?? []).flatMap(splitNode);
	const mathsAt = content.findIndex((child) => mathsBlockOf(child) !== undefined);
	if (mathsAt < 0) return `<p>${convertInlineContent(content, context)}</p>`;
	return (
		convertPart(content.slice(0, mathsAt), context) +
		renderBlockMaths(mathsBlockOf(content[mathsAt]) ?? "", context) +
		convertPart(content.slice(mathsAt + 1), context)
	);
}

function mathsBlockOf(node: AdfNode): string | undefined {
	return node?.type === "text" ? decodeMark(node.text ?? "")?.mathsBlock : undefined;
}

/** One side of the maths in a paragraph, without the line break next to it. */
function convertPart(content: AdfNode[], context: PageContext): string {
	const html = convertParagraph({ content }, context);
	return html
		.replace(/^<p>(?:\s|<br \/>)+/, "<p>")
		.replace(/(?:\s|<br \/>)+<\/p>$/, "</p>")
		.replace(/^<p><\/p>$/, "");
}

function openMacro(macro: string, title: string | undefined): string {
	const titleParam = title ? `<ac:parameter ac:name="title">${escapeHtml(title)}</ac:parameter>` : "";
	return `<ac:structured-macro ac:name="${macro}">${titleParam}<ac:rich-text-body>`;
}
const MACRO_END = "</ac:rich-text-body></ac:structured-macro>";

function isCode(node: AdfNode): boolean {
	return Array.isArray(node?.marks) && node.marks.some((mark: AdfNode) => mark?.type === "code");
}

function convertText(node: AdfNode, context: PageContext): string {
	const text: string = node.text ?? "";
	const marks: AdfNode[] = (node.marks ?? []).filter((mark: AdfNode) => mark && !isFileNameLink(mark, text));
	const mark = isCode(node) ? undefined : decodeMark(text);
	if (!mark || mark.code !== undefined) {
		const html = convertPlainText(text);
		return html && applyMarks(marks, html);
	}
	// Neither a page link nor a macro can be in another link.
	return applyMarks(
		marks.filter(({ type }) => type !== "link"),
		renderMark(mark, context),
	);
}

/** Text in which code is the only kind of mark. */
function convertPlainText(text: string): string {
	return splitAtMarks(text)
		.map((part) => {
			const code = decodeMark(part)?.code;
			return code === undefined ? escapeHtml(part) : `<code>${escapeHtml(code)}</code>`;
		})
		.join("");
}

function renderMark({ link, maths, mathsBlock }: Mark, context: PageContext): string {
	if (link) return renderLink(link);
	if (maths !== undefined) return renderInlineMaths(maths, context);
	return mathsBlock === undefined ? "" : renderBlockMaths(mathsBlock, context);
}

/** The first mark is the outermost. */
function applyMarks(marks: AdfNode[], html: string): string {
	return marks.reduceRight((inner, mark) => applyMark(mark, inner), html);
}

/** The library takes the name of a file, such as README.md, for an address in Moldova. */
function isFileNameLink({ type, attrs }: AdfNode, text: string): boolean {
	return type === "link" && attrs?.href === `http://${text}` && /^[^/]+\.(?:md|py|rs|sh|so)$/i.test(text);
}

function renderInlineMaths(tex: string, context: PageContext): string {
	// Without the LaTeX Math app, `mathinline` shows as an "unknown macro" error.
	if (context.latexRendering === "fallback") return `<code>${escapeHtml(tex)}</code>`;
	return (
		`<ac:structured-macro ac:name="mathinline">` +
		`<ac:parameter ac:name="body">${escapeHtml(tex)}</ac:parameter>` +
		`</ac:structured-macro>`
	);
}

function escapeCdataEnd(text: string): string {
	// CDATA sections terminate at "]]>". Splitting it into two CDATA sections
	// preserves the literal bytes safely.
	return text.replace(NOT_IN_XML, "").replace(/]]>/g, "]]]]><![CDATA[>");
}

function renderLink(link: PageLink): string {
	const body = `<ac:plain-text-link-body><![CDATA[${escapeCdataEnd(link.display)}]]></ac:plain-text-link-body>`;
	if (link.kind === "attachment") {
		return `<ac:link><ri:attachment ri:filename="${escapeHtml(link.filename)}" />${body}</ac:link>`;
	}
	// The anchor of a heading is its text without the spaces, case and punctuation
	// kept (Atlassian's Data Center documentation). If it is wrong for a heading with
	// unusual characters, the link still leads to the page.
	const anchor = link.anchor ? ` ac:anchor="${escapeHtml(link.anchor.replace(/\s+/g, ""))}"` : "";
	const page = link.kind === "page" ? `<ri:page ri:content-title="${escapeHtml(link.title)}" />` : "";
	return `<ac:link${anchor}>${page}${body}</ac:link>`;
}

/**
 * Render a frontmatter metadata block as a Confluence Page Properties (details)
 * macro: a 2-column property/value table, in which a value can be a link. The
 * details macro also lets Confluence roll these up in a Page Properties Report.
 */
function renderMetadataPanel(fields: MetaField[], context: PageContext): string {
	const rows = fields
		.filter((f) => f.values && f.values.length > 0)
		.map((f) => {
			const vals = f.values
				.map(({ text, link, url }) => {
					if (link) return renderLink(link);
					const marks = url === undefined ? [] : [{ type: "link", attrs: { href: url } }];
					return convertInlineContent([{ type: "text", text, marks }], context);
				})
				.join(", ");
			return `<tr><th><p>${escapeHtml(f.label)}</p></th><td><p>${vals}</p></td></tr>`;
		})
		.join("");
	if (!rows) return "";
	return (
		`<ac:structured-macro ac:name="details">` +
		`<ac:rich-text-body><table><tbody>${rows}</tbody></table></ac:rich-text-body>` +
		`</ac:structured-macro>`
	);
}

// --- Inline HTML and Obsidian highlights ------------------------------------
// The library's parser passes both `<sub>2</sub>` and `==text==` on as plain text.
// A pair of tags can start in one text node and end in another, for example around
// a link, so pairs are looked for in the whole paragraph.

/** A tag that is written as text, or an `==`. Shown as `literal` when it has no partner. */
interface Tag {
	name: string;
	role: "open" | "close" | "either";
	literal: AdfNode;
}
type InlinePiece = { node: AdfNode } | { tag: Tag };

const HIGHLIGHT = "==";

/** Give each mark from the preprocessing passes a node of its own, except code, which stays in its text. */
function splitNode(node: AdfNode): AdfNode[] {
	if (node?.type !== "text" || isCode(node)) return [node];
	const nodes: AdfNode[] = [];
	let isAfterText = false;
	for (const text of splitAtMarks(node.text ?? "")) {
		const mark = decodeMark(text);
		const isText = !mark || mark.code !== undefined;
		if (isText && isAfterText) nodes[nodes.length - 1].text += text;
		else nodes.push({ ...node, text });
		isAfterText = isText;
	}
	return nodes;
}

function splitAtTags(node: AdfNode): InlinePiece[] {
	if (node?.type !== "text" || typeof node.text !== "string" || isCode(node)) return [{ node }];
	const text: string = node.text;
	const pieces: InlinePiece[] = [];
	const push = (part: string) => part && pieces.push({ node: { ...node, text: part } });
	let done = 0;
	for (const { 0: whole, 1: slash, 2: tagName, index } of text.matchAll(INLINE_TAG_OR_HIGHLIGHT)) {
		const name = tagName?.toLowerCase() ?? HIGHLIGHT;
		if (name !== HIGHLIGHT && !INLINE_TAGS.has(name)) continue;
		push(text.slice(done, index));
		done = index + whole.length;
		if (name === "br") pieces.push({ node: { type: "hardBreak" } });
		else {
			const role = name === HIGHLIGHT ? "either" : slash ? "close" : "open";
			pieces.push({ tag: { name, role, literal: { ...node, text: whole } } });
		}
	}
	push(text.slice(done));
	return pieces;
}

/**
 * Which tags have a partner. Confluence refuses a page whose tags are not nested
 * properly, so a tag that would cross another pair has none.
 */
function pairTags(pieces: readonly InlinePiece[]): Map<number, "open" | "close"> {
	const paired = new Map<number, "open" | "close">();
	let open: { name: string; at: number }[] = [];
	pieces.forEach((piece, at) => {
		if (!("tag" in piece)) return;
		const { name, role } = piece.tag;
		const partner = role === "open" ? undefined : open.filter((tag) => tag.name === name).pop();
		// An `==` only counts at the edge of a word, as in Obsidian: not in `a == b`.
		if (partner && (name !== HIGHLIGHT || touchesText(pieces[at - 1], /\S$/))) {
			paired.set(partner.at, "open").set(at, "close");
			open = open.slice(0, open.indexOf(partner));
		} else if (role !== "close" && !partner && (name !== HIGHLIGHT || touchesText(pieces[at + 1], /^\S/))) {
			open.push({ name, at });
		}
	});
	return paired;
}

function touchesText(piece: InlinePiece | undefined, edge: RegExp): boolean {
	if (!piece || "tag" in piece) return piece !== undefined && piece.tag.name !== HIGHLIGHT;
	return piece.node?.type !== "text" || edge.test(piece.node.text ?? "");
}

function convertInlineContent(content: AdfNode[] | undefined, context: PageContext): string {
	if (!Array.isArray(content)) return "";
	const pieces = content.flatMap(splitNode).flatMap(splitAtTags);
	const paired = pairTags(pieces);
	return pieces
		.map((piece, at) => {
			if ("node" in piece) return convertNode(piece.node, context);
			const { name, literal } = piece.tag;
			const role = paired.get(at);
			if (role === undefined) return convertText(literal, context);
			if (name === HIGHLIGHT) return role === "open" ? HIGHLIGHT_OPEN : HIGHLIGHT_CLOSE;
			return role === "open" ? `<${name}>` : `</${name}>`;
		})
		.join("");
}

function applyMark(mark: AdfNode, innerHtml: string): string {
	switch (mark.type) {
		case "strong":
			return `<strong>${innerHtml}</strong>`;
		case "em":
			return `<em>${innerHtml}</em>`;
		case "code":
			return `<code>${innerHtml}</code>`;
		case "strike":
			return `<span style="text-decoration: line-through;">${innerHtml}</span>`;
		case "link": {
			const href: string = mark.attrs?.href ?? "";
			// A leftover "wikilinks:" href means the library parsed a [[...]] we
			// did not preprocess — e.g. the [[...]] inside an embed ![[...]].
			// Render as plain text rather than emit a broken anchor.
			if (href.startsWith("wikilinks:")) return innerHtml;
			return `<a href="${escapeHtml(href)}">${innerHtml}</a>`;
		}
		default:
			return innerHtml;
	}
}

function convertCodeBlock(node: AdfNode, context: PageContext): string {
	const language: string | undefined = node.attrs?.language;
	const code: string = node.content?.map((child: AdfNode) => child.text ?? "").join("") ?? "";
	if (language === METADATA_LANGUAGE) {
		const fields = decodeBlock(METADATA_LANGUAGE, code);
		if (fields) return renderMetadataPanel(fields, context);
	}
	return renderCode(code, language);
}

function renderCode(code: string, language?: string): string {
	// The macro has no such language as Mermaid. This is a diagram that could not be drawn.
	const isKnown = language && language !== "mermaid";
	const langParam = isKnown ? `<ac:parameter ac:name="language">${escapeHtml(language)}</ac:parameter>` : "";
	return (
		`<ac:structured-macro ac:name="code">` +
		langParam +
		`<ac:plain-text-body><![CDATA[${escapeCdataEnd(code)}]]></ac:plain-text-body>` +
		`</ac:structured-macro>`
	);
}

function renderBlockMaths(tex: string, context: PageContext): string {
	if (context.latexRendering === "fallback") return renderCode(tex, "latex");
	return (
		`<ac:structured-macro ac:name="mathblock">` +
		`<ac:plain-text-body><![CDATA[${escapeCdataEnd(tex)}]]></ac:plain-text-body>` +
		`</ac:structured-macro>`
	);
}

function convertMedia(node: AdfNode, context: PageContext): string {
	const attrs = node.attrs ?? {};
	let filename = attrs.__fileName || attrs.alt || "";
	const displayWidth = attrs.__displayWidth ?? attrs.width;
	const width = displayWidth ? ` ac:width="${escapeHtml(String(displayWidth))}"` : "";

	if (attrs.type === "external") {
		return `<ac:image${width}>` + `<ri:url ri:value="${escapeHtml(attrs.url ?? "")}" />` + `</ac:image>`;
	}

	// A diagram has no file name of its own.
	if (!filename && attrs.id) filename = context.fileNames?.get(String(attrs.id)) ?? "";

	// File attachment
	if (filename) {
		return `<ac:image${width}>` + `<ri:attachment ri:filename="${escapeHtml(filename)}" />` + `</ac:image>`;
	}

	if (context.fileNames) {
		console.warn(
			`[ADF→Storage] Media node with no resolvable filename: id=${attrs.id}, collection=${attrs.collection}`,
		);
	}
	return "";
}

/**
 * A Confluence macro. The library puts one on the page of a folder without a landing note: a page
 * tree. Its parameters are in `attrs.parameters.macroParams`, each as `{ value }`.
 */
function convertMacro({ attrs }: AdfNode): string {
	const params = Object.entries<{ value?: unknown }>(attrs.parameters?.macroParams ?? {})
		.filter(([, { value }]) => value !== undefined && value !== null)
		.map(
			([key, { value }]) => `<ac:parameter ac:name="${escapeHtml(key)}">${escapeHtml(String(value))}</ac:parameter>`,
		);
	return `<ac:structured-macro ac:name="${escapeHtml(String(attrs.extensionKey))}">${params.join("")}</ac:structured-macro>`;
}

function cellPlainText(node: AdfNode): string {
	const collect = (n: AdfNode): string => {
		if (!n) return "";
		if (n.type === "text")
			return splitAtMarks(n.text ?? "")
				.map((part) => decodeMark(part)?.code ?? part)
				.join("");
		if (Array.isArray(n.content)) return n.content.map(collect).join("");
		return "";
	};
	return collect(node).split(INVISIBLE).join("").trim();
}

// A measurement-like cell: a number (optionally a comparator/sign prefix, a
// short unit, or a numeric range). Markdown table alignment (:---:) is discarded
// by the bundled parser, so we right-align columns that are mostly numeric — the
// main thing that makes data tables look professional.
function isNumericCell(text: string): boolean {
	const t = text.replace(/^[<>≤≥~±=\s]+/, "").trim();
	if (!/^[0-9]/.test(t)) return false;
	return /^[0-9][0-9.,]*( ?[a-zA-Z%×°µ/]{1,6})?( ?[-–—] ?[0-9][0-9.,]*( ?[a-zA-Z%×°µ/]{1,6})?)?$/.test(t);
}

// Empty / placeholder cells are neutral — they shouldn't stop a numeric column
// from being right-aligned.
function isPlaceholderCell(text: string): boolean {
	return text === "" || /^(n\/?a|tbd|tbc|—|–|-{1,3}|\.{1,3}|\?|✓|✗|✔|✘|x)$/i.test(text);
}

function convertTable(node: AdfNode, context: PageContext): string {
	const layout = node.attrs?.layout;
	const classAttr = layout ? ` class="${escapeHtml(layout)}"` : "";
	const rows: AdfNode[][] = (node.content ?? []).map((row: AdfNode) => row.content ?? []);
	// The rows after the header decide which columns are aligned to the right.
	const numeric: number[] = [];
	const filled: number[] = [];
	for (const row of rows.slice(1)) {
		row.forEach((cell, column) => {
			const text = cellPlainText(cell);
			if (isPlaceholderCell(text)) return;
			filled[column] = (filled[column] ?? 0) + 1;
			if (isNumericCell(text)) numeric[column] = (numeric[column] ?? 0) + 1;
		});
	}
	const isRight = filled.map((count, column) => count >= 2 && (numeric[column] ?? 0) >= count * 0.6);
	const body = rows.map((row) => {
		const cells = row.map((cell, column) => {
			const tag = cell.type === "tableHeader" ? "th" : "td";
			const style = isRight[column] ? ` style="text-align: right"` : "";
			// A cell can hold text that is in no paragraph, and that can have a highlight in it.
			return `<${tag}${style}>${convertInlineContent(cell.content, context)}</${tag}>`;
		});
		return `<tr>${cells.join("")}</tr>`;
	});
	return `<table${classAttr}><tbody>${body.join("")}</tbody></table>`;
}

function convertNode(node: AdfNode, context: PageContext): string {
	if (!node || !node.type) return "";

	switch (node.type) {
		case "doc":
			return convertChildren(node, context);
		case "paragraph":
			return convertParagraph(node, context);
		case "heading": {
			const level = node.attrs?.level ?? 1;
			return `<h${level}>${convertInlineContent(node.content, context)}</h${level}>`;
		}
		case "text":
			return convertText(node, context);
		case "hardBreak":
			return `<br />`;
		case "rule":
			return `<hr />`;
		case "bulletList":
			return `<ul>${convertChildren(node, context)}</ul>`;
		case "orderedList":
			return `<ol>${convertChildren(node, context)}</ol>`;
		case "listItem":
			return `<li>${convertChildren(node, context)}</li>`;
		case "blockquote":
			return `<blockquote>${convertChildren(node, context)}</blockquote>`;
		case "codeBlock":
			return convertCodeBlock(node, context);
		case "table":
			return convertTable(node, context);
		case "mediaSingle":
			return convertChildren(node, context);
		case "media":
			return convertMedia(node, context);
		case "inlineCard":
			return `<a href="${escapeHtml(node.attrs?.url ?? "")}">${escapeHtml(node.attrs?.url ?? "")}</a>`;
		case "mention": {
			const userKey = String(node.attrs?.id ?? "");
			return `<ac:link><ri:user ri:userkey="${escapeHtml(userKey)}" /></ac:link>`;
		}
		case "inlineExtension":
			return convertMacro(node);
		default:
			// Unknown node type: render children if any, otherwise empty
			console.warn(`[ADF→Storage] Unknown node type: ${node.type}`);
			return convertChildren(node, context);
	}
}

/** Convert an ADF document, or a part of one, to Confluence storage format (XHTML). */
export function convertAdfToStorageFormat(adf: AdfNode, options: StorageFormatOptions = {}): string {
	return convertNode(adf, { latexRendering: "appfire", ...options });
}

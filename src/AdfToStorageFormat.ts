/**
 * Converts Atlassian Document Format (ADF) JSON to Confluence storage format (XHTML).
 *
 * The @markdown-confluence/lib Publisher sends content as atlas_doc_format,
 * but many Confluence instances silently ignore it. This converter produces
 * the documented Confluence Data Center 9.2 storage (XHTML) format instead,
 * without needing to call any conversion endpoint.
 */

import { INLINE_TAGS } from "./plainText";
import { calloutMacro } from "./quoteBlocks";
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

function convertChildren(node: AdfNode): string {
	if (!node.content || !Array.isArray(node.content)) return "";
	return convertBlocks(node.content);
}

/** Convert siblings, and put quotes and callouts back together (see quoteBlocks.ts). */
function convertBlocks(nodes: AdfNode[]): string {
	const unclosed: string[] = [];
	let out = "";
	for (const node of nodes) {
		const mark = quoteMarkOf(node);
		if (mark === undefined) {
			const html = convertNode(node);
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
function convertParagraph(node: AdfNode): string {
	const content: AdfNode[] = (node.content ?? []).flatMap(splitNode);
	const mathsAt = content.findIndex((child) => mathsBlockOf(child) !== undefined);
	if (mathsAt < 0) return `<p>${convertInlineContent(content)}</p>`;
	return (
		convertPart(content.slice(0, mathsAt)) +
		renderBlockMaths(mathsBlockOf(content[mathsAt]) ?? "") +
		convertPart(content.slice(mathsAt + 1))
	);
}

function mathsBlockOf(node: AdfNode): string | undefined {
	return node?.type === "text" ? decodeMark(node.text ?? "")?.mathsBlock : undefined;
}

/** One side of the maths in a paragraph, without the line break next to it. */
function convertPart(content: AdfNode[]): string {
	const html = convertParagraph({ content });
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

function convertText(node: AdfNode): string {
	const text: string = node.text ?? "";
	const marks: AdfNode[] = (node.marks ?? []).filter((mark: AdfNode) => mark && !isFileNameLink(mark, text));
	const mark = isCode(node) ? undefined : decodeMark(text);
	if (!mark || mark.code !== undefined) return applyMarks(marks, convertPlainText(text));
	// Neither a page link nor a macro can be in another link.
	return applyMarks(
		marks.filter(({ type }) => type !== "link"),
		renderMark(mark),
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

function renderMark({ link, maths, mathsBlock }: Mark): string {
	if (link) return renderLink(link);
	if (maths !== undefined) return renderInlineMaths(maths);
	return mathsBlock === undefined ? "" : renderBlockMaths(mathsBlock);
}

/** The first mark is the outermost. */
function applyMarks(marks: AdfNode[], html: string): string {
	return marks.reduceRight((inner, mark) => applyMark(mark, inner), html);
}

/** The library takes the name of a file, such as README.md, for an address in Moldova. */
function isFileNameLink({ type, attrs }: AdfNode, text: string): boolean {
	return type === "link" && attrs?.href === `http://${text}` && /^[^/]+\.(?:md|py|rs|sh|so)$/i.test(text);
}

function renderInlineMaths(tex: string): string {
	// Without the LaTeX Math app, `mathinline` shows as an "unknown macro" error.
	if (activeLatexRendering === "fallback") return `<code>${escapeHtml(tex)}</code>`;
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

function renderLink(p: PageLink): string {
	const body = `<ac:plain-text-link-body><![CDATA[${escapeCdataEnd(p.display ?? "")}]]></ac:plain-text-link-body>`;
	// Confluence heading auto-anchors are the heading text with whitespace
	// removed (case + punctuation preserved) — verified against Atlassian DC
	// docs. NB: fragile for headings with special characters, but the page
	// link still resolves even when the anchor does not.
	const anchorAttr = p.anchor ? ` ac:anchor="${escapeHtml(p.anchor.replace(/\s+/g, ""))}"` : "";
	if (p.kind === "attachment") {
		// A file uploaded to THIS page (a script, notebook, dataset). Anchors have
		// no meaning for an attachment, so they are dropped.
		return `<ac:link>` + `<ri:attachment ri:filename="${escapeHtml(p.filename ?? "")}" />` + body + `</ac:link>`;
	}
	if (p.kind === "anchor") {
		// Same-page heading link — no <ri:page>.
		return `<ac:link${anchorAttr}>${body}</ac:link>`;
	}
	return `<ac:link${anchorAttr}>` + `<ri:page ri:content-title="${escapeHtml(p.title ?? "")}" />` + body + `</ac:link>`;
}

/**
 * Render a frontmatter metadata block as a Confluence Page Properties (details)
 * macro: a 2-column property/value table. Relationship values resolved to a page
 * become ac:links; everything else is plain text. The details macro also lets
 * Confluence roll these up in a Page Properties Report.
 */
function renderMetadataPanel(fields: MetaField[]): string {
	const rows = fields
		.filter((f) => f.values && f.values.length > 0)
		.map((f) => {
			const vals = f.values
				.map((v) =>
					v.link
						? renderLink({
								kind: "page",
								title: v.link.title,
								anchor: v.link.anchor,
								display: v.link.display,
							})
						: convertInlineContent([{ type: "text", text: v.text }]),
				)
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

function convertInlineContent(content: AdfNode[] | undefined): string {
	if (!Array.isArray(content)) return "";
	const pieces = content.flatMap(splitNode).flatMap(splitAtTags);
	const paired = pairTags(pieces);
	return pieces
		.map((piece, at) => {
			if ("node" in piece) return convertNode(piece.node);
			const { name, literal } = piece.tag;
			const role = paired.get(at);
			if (role === undefined) return convertText(literal);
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
		case "underline":
			return `<u>${innerHtml}</u>`;
		case "subsup":
			if (mark.attrs?.type === "sub") return `<sub>${innerHtml}</sub>`;
			if (mark.attrs?.type === "sup") return `<sup>${innerHtml}</sup>`;
			return innerHtml;
		case "textColor":
			return `<span style="color: ${escapeHtml(mark.attrs?.color ?? "")}">${innerHtml}</span>`;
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

function convertCodeBlock(node: AdfNode): string {
	const language: string | undefined = node.attrs?.language;
	const code: string = node.content?.map((child: AdfNode) => child.text ?? "").join("") ?? "";
	if (language === METADATA_LANGUAGE) {
		const fields = decodeBlock(METADATA_LANGUAGE, code);
		if (fields) return renderMetadataPanel(fields);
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

function renderBlockMaths(tex: string): string {
	if (activeLatexRendering === "fallback") return renderCode(tex, "latex");
	return (
		`<ac:structured-macro ac:name="mathblock">` +
		`<ac:plain-text-body><![CDATA[${escapeCdataEnd(tex)}]]></ac:plain-text-body>` +
		`</ac:structured-macro>`
	);
}

// Module-level reference to the active file map during conversion.
// Set by convertAdfToStorageFormat() and used by convertMedia() to resolve
// attachment filenames for media nodes that only have collection/id (e.g. mermaid).
let activeFileMap: Map<string, string> | undefined;

/** LaTeX rendering strategy for the current conversion (see StorageFormatOptions). */
export type LatexRendering = "appfire" | "fallback";
let activeLatexRendering: LatexRendering = "appfire";

function convertMedia(node: AdfNode): string {
	const attrs = node.attrs ?? {};
	let filename = attrs.__fileName || attrs.alt || "";
	const displayWidth = attrs.__displayWidth ?? attrs.width;
	const width = displayWidth ? ` ac:width="${escapeHtml(String(displayWidth))}"` : "";

	if (attrs.type === "external") {
		return `<ac:image${width}>` + `<ri:url ri:value="${escapeHtml(attrs.url ?? "")}" />` + `</ac:image>`;
	}

	// If no filename, try resolving from the attachment file map (populated
	// from attachment upload responses). This handles media nodes created by
	// MermaidRendererPlugin which only have collection/id but no __fileName.
	if (!filename && attrs.id && activeFileMap) {
		const lookupId = String(attrs.id);
		filename = activeFileMap.get(lookupId) ?? "";
	}

	// File attachment
	if (filename) {
		return `<ac:image${width}>` + `<ri:attachment ri:filename="${escapeHtml(filename)}" />` + `</ac:image>`;
	}

	// Fallback: no filename could be resolved
	console.warn(`[ADF→Storage] Media node with no resolvable filename: id=${attrs.id}, collection=${attrs.collection}`);
	return "";
}

/**
 * A panel or an expand section from an `adf` code block. Callouts do not come this
 * way: see quoteBlocks.ts.
 */
function convertPanel(node: AdfNode): string {
	return openMacro(calloutMacro(node.attrs?.panelType ?? "info"), undefined) + convertChildren(node) + MACRO_END;
}

function convertExpand(node: AdfNode): string {
	return openMacro("expand", node.attrs?.title) + convertChildren(node) + MACRO_END;
}

/**
 * Convert an ADF extension node — a Confluence macro — to a storage-format
 * `<ac:structured-macro>`. Covers `extension`/`inlineExtension`/`bodiedExtension`.
 * Without this, macro nodes fall through to the "unknown node" path and render as
 * empty content: notably the library's folder landing pages, whose body is a Page
 * Tree macro (`extensionKey: "pagetree"`), were publishing blank on Data Center.
 * Macro params come from `attrs.parameters.macroParams` (each `{ value }`); a
 * bodiedExtension's children become the macro's rich-text body.
 */
function convertExtension(node: AdfNode): string {
	const macro = node.attrs?.extensionKey;
	if (!macro) return convertChildren(node); // not a macro we can name — fall back
	const macroParams = node.attrs?.parameters?.macroParams ?? {};
	let params = "";
	for (const key of Object.keys(macroParams)) {
		const value = macroParams[key]?.value;
		if (value === undefined || value === null) continue;
		params += `<ac:parameter ac:name="${escapeHtml(key)}">${escapeHtml(String(value))}</ac:parameter>`;
	}
	const body =
		node.content && node.content.length > 0 ? `<ac:rich-text-body>${convertChildren(node)}</ac:rich-text-body>` : "";
	return `<ac:structured-macro ac:name="${escapeHtml(String(macro))}">${params}${body}</ac:structured-macro>`;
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

function convertTable(node: AdfNode): string {
	const width = node.attrs?.width;
	const layout = node.attrs?.layout;
	let style = "";
	if (width) style += `width: ${width}px;`;
	const styleAttr = style ? ` style="${style}"` : "";
	const classAttr = layout ? ` class="${escapeHtml(layout)}"` : "";

	const rows: AdfNode[] = Array.isArray(node.content) ? node.content : [];
	// Decide per-column right-alignment from the data rows (skip the header).
	const numeric: number[] = [];
	const dataCount: number[] = [];
	rows.forEach((row, ri) => {
		if (ri === 0) return;
		let ci = 0;
		(row.content ?? []).forEach((cell: AdfNode) => {
			const txt = cellPlainText(cell);
			if (!isPlaceholderCell(txt)) {
				dataCount[ci] = (dataCount[ci] ?? 0) + 1;
				if (isNumericCell(txt)) numeric[ci] = (numeric[ci] ?? 0) + 1;
			}
			ci += Math.max(1, cell.attrs?.colspan ?? 1);
		});
	});
	const rightCol = dataCount.map((dc, ci) => dc >= 2 && (numeric[ci] ?? 0) >= dc * 0.6);

	const body = rows
		.map((row) => {
			let ci = 0;
			const cells = (row.content ?? [])
				.map((cell: AdfNode) => {
					const tag = cell.type === "tableHeader" ? "th" : "td";
					const align = rightCol[ci] ? "right" : undefined;
					ci += Math.max(1, cell.attrs?.colspan ?? 1);
					return convertTableCell(tag, cell, align);
				})
				.join("");
			return `<tr>${cells}</tr>`;
		})
		.join("");
	return `<table${classAttr}${styleAttr}><tbody>${body}</tbody></table>`;
}

function convertTableCell(tag: string, node: AdfNode, align?: string): string {
	const attrs = node.attrs ?? {};
	const parts: string[] = [];
	if (attrs.colspan && attrs.colspan > 1) parts.push(` colspan="${attrs.colspan}"`);
	if (attrs.rowspan && attrs.rowspan > 1) parts.push(` rowspan="${attrs.rowspan}"`);
	const styles: string[] = [];
	if (attrs.background) styles.push(`background-color: ${escapeHtml(attrs.background)}`);
	if (align) styles.push(`text-align: ${align}`);
	if (styles.length) parts.push(` style="${styles.join("; ")}"`);
	// convertInlineContent (not convertChildren) so ==highlights== render in
	// cells too. Harmless when a cell wraps block content (paragraphs): those
	// nodes are passed through convertNode unchanged.
	return `<${tag}${parts.join("")}>${convertInlineContent(node.content)}</${tag}>`;
}

const STATUS_COLOUR_TO_DC: Record<string, string> = {
	neutral: "Grey",
	grey: "Grey",
	gray: "Grey",
	red: "Red",
	yellow: "Yellow",
	green: "Green",
	blue: "Blue",
	purple: "Blue",
};

function convertNode(node: AdfNode): string {
	if (!node || !node.type) return "";

	switch (node.type) {
		case "doc":
			return convertChildren(node);
		case "paragraph":
			return convertParagraph(node);
		case "heading": {
			const level = node.attrs?.level ?? 1;
			return `<h${level}>${convertInlineContent(node.content)}</h${level}>`;
		}
		case "text":
			return convertText(node);
		case "hardBreak":
			return `<br />`;
		case "rule":
			return `<hr />`;
		case "bulletList":
			return `<ul>${convertChildren(node)}</ul>`;
		case "orderedList":
			return `<ol${node.attrs?.order > 1 ? ` start="${Number(node.attrs.order)}"` : ""}>${convertChildren(node)}</ol>`;
		case "listItem":
			return `<li>${convertChildren(node)}</li>`;
		case "blockquote":
			return `<blockquote>${convertChildren(node)}</blockquote>`;
		case "codeBlock":
			return convertCodeBlock(node);
		case "table":
			return convertTable(node);
		case "tableRow":
			return `<tr>${convertChildren(node)}</tr>`;
		case "tableHeader":
			return convertTableCell("th", node);
		case "tableCell":
			return convertTableCell("td", node);
		case "mediaSingle":
			return convertChildren(node);
		case "mediaGroup":
			return convertChildren(node);
		case "media":
			return convertMedia(node);
		case "inlineCard":
			return `<a href="${escapeHtml(node.attrs?.url ?? "")}">${escapeHtml(node.attrs?.url ?? "")}</a>`;
		case "emoji":
			return escapeHtml(String(node.attrs?.text ?? node.attrs?.shortName ?? ""));
		case "panel":
			return convertPanel(node);
		case "expand":
		case "nestedExpand":
			return convertExpand(node);
		case "status": {
			const text = node.attrs?.text ?? "";
			const rawColor = String(node.attrs?.color ?? "neutral").toLowerCase();
			const color = STATUS_COLOUR_TO_DC[rawColor] ?? "Grey";
			return (
				`<ac:structured-macro ac:name="status">` +
				`<ac:parameter ac:name="title">${escapeHtml(text)}</ac:parameter>` +
				`<ac:parameter ac:name="colour">${escapeHtml(color)}</ac:parameter>` +
				`</ac:structured-macro>`
			);
		}
		case "taskList":
			return `<ac:task-list>${convertChildren(node)}</ac:task-list>`;
		case "taskItem": {
			const status = node.attrs?.state === "DONE" ? "complete" : "incomplete";
			return `<ac:task><ac:task-status>${status}</ac:task-status><ac:task-body>${convertInlineContent(node.content)}</ac:task-body></ac:task>`;
		}
		case "mention": {
			const userKey = String(node.attrs?.id ?? "");
			return `<ac:link><ri:user ri:userkey="${escapeHtml(userKey)}" /></ac:link>`;
		}
		case "extension":
		case "inlineExtension":
		case "bodiedExtension":
			return convertExtension(node);
		default:
			// Unknown node type: render children if any, otherwise empty
			console.warn(`[ADF→Storage] Unknown node type: ${node.type}`);
			return convertChildren(node);
	}
}

export interface StorageFormatOptions {
	/**
	 * How to render LaTeX. "appfire" emits the mathblock/mathinline macros (the
	 * default, correct when the LaTeX Math app is installed); "fallback" emits a
	 * `latex` code macro / inline `<code>` so the source stays readable on an
	 * instance without the app, where the macros would render as error boxes.
	 */
	latexRendering?: LatexRendering;
}

/**
 * Convert an ADF document (as parsed JSON object) to Confluence storage format XHTML.
 * @param adf The ADF document JSON
 * @param fileMap Optional map of attachment ID → filename, used to resolve media nodes
 *               that only have id/collection (e.g. mermaid chart attachments)
 * @param options Rendering options (currently the LaTeX strategy)
 */
export function convertAdfToStorageFormat(
	adf: AdfNode,
	fileMap?: Map<string, string>,
	options?: StorageFormatOptions,
): string {
	activeFileMap = fileMap;
	activeLatexRendering = options?.latexRendering ?? "appfire";
	try {
		if (!adf) return "";
		if (adf.type === "doc") {
			return convertChildren(adf);
		}
		// If it's not a doc node, try to convert it directly
		return convertNode(adf);
	} finally {
		activeFileMap = undefined;
		activeLatexRendering = "appfire";
	}
}

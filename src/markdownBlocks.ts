/**
 * The block structure of a note, read with the parser that the publishing library
 * uses, so that both take the same lines for code or a quote. `markdown-it` is pinned
 * to the version that the library depends on.
 */
import MarkdownIt from "markdown-it";
import { INVISIBLE } from "./sentinels";

const textParser = new MarkdownIt("commonmark", { html: false });
const blockParser = new MarkdownIt("commonmark", { html: false }).enable("table");
blockParser.core.ruler.enableOnly(["normalize", "block"]);

/** Lines `start` up to, but not including, `end`. */
export interface LineRange {
	start: number;
	end: number;
}

function linesOf(tokens: ReturnType<typeof blockParser.parse>, ...types: string[]): LineRange[] {
	return tokens
		.filter(({ type, map }) => types.includes(type) && map)
		.map(({ map }) => ({ start: map![0], end: map![1] }));
}

/** The quotes and callouts that are not inside another one. */
export function outermostQuotes(markdown: string): LineRange[] {
	if (!markdown.includes(">")) return [];
	let depth = 0;
	const outermost = blockParser.parse(markdown, {}).filter(({ type }) => {
		if (type === "blockquote_close") depth--;
		return type === "blockquote_open" && depth++ === 0;
	});
	return linesOf(outermost, "blockquote_open");
}

/** The tables, and the headings and rules that are in a list. */
export function nestedBlocks(markdown: string): LineRange[] {
	let depth = 0;
	const blocks = blockParser.parse(markdown, {}).filter(({ type }) => {
		if (type === "list_item_open") depth++;
		if (type === "list_item_close") depth--;
		return depth > 0 || type === "table_open";
	});
	return linesOf(blocks, "table_open", "heading_open", "hr");
}

/** The line that closes a code block which would otherwise go on after the text, if there is one. */
export function missingFence(markdown: string): string | undefined {
	// What is in a list ends with the list.
	const fences = blockParser.parse(markdown, {}).filter(({ type, level }) => type === "fence" && level === 0);
	const fence = fences.pop();
	if (!fence) return undefined;
	const [start, end] = fence.map!;
	const last = end > start + 1 ? markdown.split("\n")[end - 1].trim() : "";
	const isClosed = last.startsWith(fence.markup) && last.split(fence.markup[0]).join("") === "";
	return isClosed ? undefined : fence.markup;
}

/** The first `# heading` that is not inside a list, a quote or code. */
export function firstHeading(markdown: string): { line: number; text: string } | undefined {
	const tokens = blockParser.parse(markdown, {});
	const at = tokens.findIndex(
		({ type, tag, level, markup }) => type === "heading_open" && tag === "h1" && level === 0 && markup === "#",
	);
	return at < 0 ? undefined : { line: tokens[at].map![0], text: tokens[at + 1].content };
}

/** The first row of a table, and the line under it. */
const TABLE = /^.*\n[ \t|:-]+(?:\n|$)/;

/**
 * The text a reader sees in each paragraph, heading, table row and code block, in order.
 * Rows are not divided into cells, because the library does not always do so in the same
 * places.
 */
export function visibleText(markdown: string): string[] {
	return textParser.parse(markdown, {}).flatMap(({ type, content, info, children }) => {
		if (type === "code_block" || type === "fence") return info.trim() === "adf" ? [] : [content];
		if (type !== "inline") return [];
		const text = (children ?? []).map((child) => (child.type.endsWith("break") ? "\n" : textOf(child))).join("");
		return TABLE.test(text) ? text.split("\n") : [text.split("\n").join(" ")];
	});
}

function textOf({ type, content }: { type: string; content: string }): string {
	return type === "text" || type === "code_inline" ? content : "";
}

/** List markers, up to a rule such as "- - -" that looks like more of them. */
const CONTAINER = /^[ \t]*(?:(?!([-*])(?:[ \t]*\1){2,}[ \t]*$)(?:[-+*]|\d{1,9}[.)])[ \t]+)*/;

/** The indentation and the list markers at the start of a line. */
export function containerPrefix(line: string): string {
	return CONTAINER.exec(line)![0];
}

/** Whitespace of the same width as a container prefix, for the lines that follow it. */
export function indentLike(prefix: string): string {
	return prefix.replace(/\S/g, " ");
}

// Private-use characters around the number of a piece of code.
const PLACEHOLDER = /\uE000(\d+)\uE001/g;

/**
 * A note with its code taken out, so that Obsidian syntax can be rewritten without
 * touching any syntax inside code.
 */
export class MaskedMarkdown {
	/** The note, with a placeholder for each code span and code block. */
	readonly text: string;
	private readonly code: string[] = [];

	constructor(markdown: string) {
		let text = "";
		let done = 0;
		for (const { start, end, isSpan } of codeRanges(markdown)) {
			const code = markdown.slice(start, end);
			text += `${markdown.slice(done, start)}\uE000${this.code.length}\uE001`;
			// The library also looks for images in code spans.
			this.code.push(isSpan ? code.replace(/!(?=\[)/g, `!${INVISIBLE}`) : code);
			done = end;
		}
		this.text = text + markdown.slice(done);
	}

	readonly reveal = (text: string): string =>
		text.replace(PLACEHOLDER, (placeholder: string, index: string) => this.code[Number(index)] ?? placeholder);
}

interface CodeRange {
	start: number;
	end: number;
	isSpan: boolean;
}

/** Where the code blocks and code spans are, in order. */
function codeRanges(markdown: string): CodeRange[] {
	if (!/[`~]| {4}|\t/.test(markdown)) return [];
	const lines = markdown.split("\n");
	const starts: number[] = [];
	let offset = 0;
	for (const line of lines) {
		starts.push(offset);
		offset += line.length + 1;
	}
	const tokens = blockParser.parse(markdown, {});
	const blocks = linesOf(tokens, "fence", "code_block").map(({ start, end }) => {
		const fence = lines[start].search(/`{3}|~{3}/);
		const indent = fence >= 0 ? fence : containerPrefix(lines[start]).length;
		return { start: starts[start] + indent, end: starts[end - 1] + lines[end - 1].length, isSpan: false };
	});
	const paragraphs = linesOf(tokens, "inline").map(({ start, end }) => ({
		start: starts[start],
		text: lines.slice(start, end).join("\n"),
	}));
	const cells = linesOf(tokens, "tr_open").flatMap(({ start }) =>
		[...lines[start].matchAll(/(?:\\.|[^\\|])+/g)].map(({ 0: text, index }) => ({
			start: starts[start] + index,
			text,
		})),
	);
	const spans = [...paragraphs, ...cells].flatMap(({ start, text }) =>
		codeSpans(text).map(([from, to]) => ({ start: start + from, end: start + to, isSpan: true })),
	);
	return [...blocks, ...spans].sort((a, b) => a.start - b.start);
}

/** Code spans in one paragraph, by CommonMark's rules: a backslash only escapes the opening backtick. */
function codeSpans(text: string): [start: number, end: number][] {
	const spans: [number, number][] = [];
	const run = /\\[\s\S]|`+/g;
	for (let opener = run.exec(text); opener; opener = run.exec(text)) {
		if (opener[0][0] === "\\") continue;
		const ticks = opener[0];
		const closer = new RegExp(`(?<!\`)${ticks}(?!\`)`, "g");
		closer.lastIndex = run.lastIndex;
		if (!closer.exec(text)) continue;
		spans.push([opener.index, closer.lastIndex]);
		run.lastIndex = closer.lastIndex;
	}
	return spans;
}

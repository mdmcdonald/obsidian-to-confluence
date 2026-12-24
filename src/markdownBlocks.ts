/**
 * The block structure of a note, read with the parser that the publishing library
 * uses, so that both take the same lines for code or a quote. `markdown-it` is pinned
 * to the version that the library depends on.
 */
import MarkdownIt from "markdown-it";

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

export interface QuoteLines extends LineRange {
	/** How far the text of the list item around the quote is indented, or 0 outside a list. */
	listIndent: number;
}

/** The quotes and callouts that are not inside another one. */
export function outermostQuotes(markdown: string): QuoteLines[] {
	if (!markdown.includes(">")) return [];
	const lines = markdown.split("\n");
	const quotes: QuoteLines[] = [];
	const listIndents: number[] = [];
	let depth = 0;
	for (const { type, map } of blockParser.parse(markdown, {})) {
		if (type === "list_item_open") listIndents.push(containerPrefix(lines[map![0]]).length);
		if (type === "list_item_close") listIndents.pop();
		if (type === "blockquote_close") depth--;
		if (type === "blockquote_open" && depth++ === 0) {
			quotes.push({ start: map![0], end: map![1], listIndent: listIndents.at(-1) ?? 0 });
		}
	}
	return quotes;
}

/** The addresses that `[name]: address` lines give, by name (see normaliseReference). */
export function linkReferences(markdown: string): ReadonlyMap<string, string> {
	const env: { references?: Record<string, { href: string }> } = {};
	if (markdown.includes("]:")) blockParser.parse(markdown, env);
	return new Map(Object.entries(env.references ?? {}).map(([name, { href }]) => [name, href]));
}

/** The form in which two names of a reference are the same. */
export const normaliseReference = blockParser.utils.normalizeReference;

export interface BlockLines {
	/** Code between fences. */
	fenced: LineRange[];
	/** Code that is only indented. */
	indented: LineRange[];
	/** Paragraphs and headings. */
	paragraphs: LineRange[];
	/** Rows of tables, each on one line. */
	tableRows: LineRange[];
}

/** Which lines are code, text and tables. */
export function blockLines(markdown: string): BlockLines {
	const tokens = blockParser.parse(markdown, {});
	return {
		fenced: linesOf(tokens, "fence"),
		indented: linesOf(tokens, "code_block"),
		paragraphs: linesOf(tokens, "inline"),
		tableRows: linesOf(tokens, "tr_open"),
	};
}

/** Change the rows of tables one by one, and all that is between two tables as a whole. */
export function mapTableRows(
	markdown: string,
	changeRow: (row: string) => string,
	changeRest: (text: string) => string,
): string {
	const rows = new Set(markdown.includes("|") ? blockLines(markdown).tableRows.map(({ start }) => start) : []);
	if (rows.size === 0) return changeRest(markdown);
	const out: string[] = [];
	let rest: string[] = [];
	const endRest = () => {
		if (rest.length > 0) out.push(changeRest(rest.join("\n")));
		rest = [];
	};
	markdown.split("\n").forEach((line, at) => {
		if (!rows.has(at)) return void rest.push(line);
		endRest();
		out.push(changeRow(line));
	});
	endRest();
	return out.join("\n");
}

/** The tables, and the headings and rules that are in a list. */
export function nestedBlocks(markdown: string): (LineRange & { isTable: boolean })[] {
	let depth = 0;
	return blockParser.parse(markdown, {}).flatMap(({ type, map }) => {
		if (type === "list_item_open") depth++;
		if (type === "list_item_close") depth--;
		const isTable = type === "table_open";
		const isNested = depth > 0 && (type === "heading_open" || type === "hr");
		return isTable || isNested ? [{ start: map![0], end: map![1], isTable }] : [];
	});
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

/** Whether the library takes a paragraph for a table. */
function isTable(paragraph: string): boolean {
	const [header, line = ""] = paragraph.split("\n");
	const cellsOf = (row: string, bar: RegExp) =>
		row
			.trim()
			.replace(/^\||\|$/g, "")
			.split(bar);
	const columns = cellsOf(line, /\|/);
	return (
		header.includes("|") &&
		columns.every((column) => /^\s*:?-+:?\s*$/.test(column)) &&
		cellsOf(header, /(?<!\\)\|/).length <= columns.length
	);
}

/**
 * The text a reader sees in each paragraph, heading, table row and code block, in order.
 * Rows are not divided into cells, because the library does not always do so in the same
 * places.
 */
export function visibleText(markdown: string): string[] {
	return textParser.parse(markdown, {}).flatMap(({ type, content, info, children }) => {
		if (type === "code_block" || type === "fence") return info.trim() === "adf" ? [] : [content];
		if (type !== "inline") return [];
		const text = (children ?? []).map(textOf).join("");
		return isTable(content) ? text.split("\n") : [text.split("\n").join(" ")];
	});
}

function textOf({ type, content, markup }: { type: string; content: string; markup: string }): string {
	if (type.endsWith("break")) return "\n";
	// Text can directly follow an address in <>.
	if (markup === "autolink") return " ";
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

/**
 * The block structure of a note, read with the parser that the publishing library
 * uses, so that both take the same lines for code, a quote or a table. `markdown-it` and
 * `markdown-it-table` are pinned to the versions that the library depends on.
 */
import MarkdownIt from "markdown-it";
import { markdownItTable } from "markdown-it-table";
import { ADDRESS_END } from "./sentinels";

const textParser = new MarkdownIt("commonmark", { html: false }).enable("strikethrough");
textParser.normalizeLinkText = (address) => address; // "%20" as a space would end it
const blockParser = new MarkdownIt("commonmark", { html: false }).enable("table");
blockParser.core.ruler.enableOnly(["normalize", "block"]);
blockParser.block.ruler.before("paragraph", "library_table", libraryTable, { alt: ["paragraph", "reference"] });

/** The library's own rule for a table. It comes before the one for paragraphs, the only other rule of this parser. */
const [readLibraryTable] = new MarkdownIt("zero").use(markdownItTable).block.ruler.getRules("");

/** Finds the tables that only the library knows, such as one whose header has fewer cells than the line under it. */
function libraryTable(state: MarkdownIt.StateBlock, start: number, end: number, silent: boolean): boolean {
	const indent = (at: number) => state.sCount[at] - state.blkIndent;
	const line = (at: number) =>
		at < end && indent(at) < 4 ? state.src.slice(state.bMarks[at] + state.tShift[at], state.eMarks[at]) : "";
	if (!readLibraryTable(state, start, end, true)) return false;
	if (silent) return true;
	let next = start + 2;
	while (indent(next) >= 0 && line(next).includes("|")) next++;
	// With 1 in place of 0, whatever follows would count as inside the table, because nothing closes it.
	state.push("table_open", "table", 0).map = [start, next];
	for (let row = start; row < next; row++) {
		if (row !== start + 1) state.push("tr_open", "tr", 0).map = [row, row + 1];
	}
	state.line = next;
	return true;
}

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
	/** How many columns the text of the list item around the quote is indented, or 0 outside a list. */
	listIndent: number;
	/** Whether the item starts with the quote, but has its marker on the line before. */
	isBelowMarker: boolean;
}

/** The quotes and callouts that are not inside another one. */
export function outermostQuotes(markdown: string): QuoteLines[] {
	if (!markdown.includes(">")) return [];
	const lines = markdown.split("\n");
	const quotes: QuoteLines[] = [];
	const items: number[] = [];
	let depth = 0;
	for (const { type, map } of blockParser.parse(markdown, {})) {
		if (type === "list_item_open") items.push(map![0]);
		if (type === "list_item_close") items.pop();
		if (type === "blockquote_close") depth--;
		if (type === "blockquote_open" && depth++ === 0) {
			const [start, end] = map!;
			const item = items.at(-1);
			const marker = item === undefined ? "" : lines[item];
			quotes.push({
				start,
				end,
				// A marker can stand alone on its line, without the space after it.
				listIndent: item === undefined ? 0 : columnsOf(containerPrefix(`${marker.trimEnd()} `)),
				isBelowMarker: item === start - 1 && containerPrefix(`${marker} `) === `${marker} `,
			});
		}
	}
	return quotes;
}

/** Where the innermost list item or quote around a place ends, or else the text. */
export function containerEnd(markdown: string, offset: number): number {
	const line = markdown.slice(0, offset).split("\n").length - 1;
	const around = linesOf(blockParser.parse(markdown, {}), "list_item_open", "blockquote_open")
		.filter(({ start, end }) => start <= line && line < end)
		.pop();
	return around ? markdown.split("\n").slice(0, around.end).join("\n").length : markdown.length;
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

/** The lines that are rows of a table. */
function tableRows(markdown: string): ReadonlySet<number> {
	return new Set(markdown.includes("|") ? blockLines(markdown).tableRows.map(({ start }) => start) : []);
}

/** Change the rows of tables one by one, and all that is between two tables as a whole. */
export function mapTableRows(
	markdown: string,
	changeRow: (row: string) => string,
	changeRest: (text: string) => string,
): string {
	const rows = tableRows(markdown);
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

/** Whether the library makes a link of an address. */
export function isLinkable(address: string): boolean {
	return textParser.validateLink(address);
}

/** The text without the addresses that the library would find in it. */
export function withoutAddresses(text: string): string {
	return (textParser.linkify.match(text) ?? []).reduceRight(
		(rest, { index, lastIndex }) => rest.slice(0, index) + rest.slice(lastIndex),
		text,
	);
}

/** Whether there is an address in a word, also right after formatting such as "~~" or the border of a cell. */
export function hasAddress(word: string): boolean {
	return textParser.linkify.test(word.replace(/[\p{S}_]/gu, " "));
}

/** The first `# heading` that is not inside a list, a quote or code. */
export function firstHeading(markdown: string): { line: number; text: string } | undefined {
	const tokens = blockParser.parse(markdown, {});
	const at = tokens.findIndex(
		({ type, tag, level, markup }) => type === "heading_open" && tag === "h1" && level === 0 && markup === "#",
	);
	return at < 0 ? undefined : { line: tokens[at].map![0], text: tokens[at + 1].content };
}

/**
 * The text a reader sees in each paragraph, heading, table row and code block, in order.
 * Rows are not divided into cells, because the library does not always do so in the same
 * places.
 */
export function visibleText(markdown: string): string[] {
	const rows = tableRows(markdown);
	return textParser.parse(markdown, {}).flatMap(({ type, content, children, map }) => {
		if (type === "code_block" || type === "fence") return [content];
		if (type !== "inline") return [];
		const lines = (children ?? []).map(textOf).join("").split("\n");
		// An address does not go on in the next cell.
		return rows.has(map![0])
			? lines.map((row) => row.replace(/\|/g, `${ADDRESS_END}$&${ADDRESS_END}`))
			: [lines.join(" ")];
	});
}

function textOf({ type, content, markup }: { type: string; content: string; markup: string }): string {
	if (type.endsWith("break")) return "\n";
	if (type === "text" || type === "code_inline") return content;
	if (markup === "autolink") return " ";
	// An address does not go on in bold text, for example.
	return /_(?:open|close)$/.test(type) ? ADDRESS_END : "";
}

/** List markers, up to a rule such as "- - -" that looks like more of them. */
const CONTAINER = /^[ \t]*(?:(?!([-*])(?:[ \t]*\1){2,}[ \t]*$)(?:[-+*]|\d{1,9}[.)])[ \t]+)*/;

/** The start of a line, after the markers of the lists it is in: a piece of a regular expression with the flag "m". */
export const LINE_START = String.raw`(?<=^[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*)`;

/** What is on a line before a place. */
export function lineBefore(text: string, offset: number): string {
	return text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset);
}

/** The indentation and the list markers at the start of a line. */
export function containerPrefix(line: string): string {
	return CONTAINER.exec(line)![0];
}

/** How wide a container prefix is. A tab goes to the next multiple of four. */
export function columnsOf(prefix: string): number {
	return Array.from(prefix).reduce((column, char) => column + (char === "\t" ? 4 - (column % 4) : 1), 0);
}

/** As much of some whitespace as it takes to reach a column. A tab in it stays, for the tabs that follow. */
export function indentUpTo(whitespace: string, column: number): string {
	let kept = "";
	for (const char of whitespace) if (columnsOf(kept) < column) kept += char;
	return kept;
}

/** Whitespace of the same width as a container prefix, for the lines that follow it. */
export function indentLike(prefix: string): string {
	return prefix.replace(/\S/g, " ");
}

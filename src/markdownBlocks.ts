/**
 * The block structure of a note, read with the parser that the publishing library
 * uses, so that both take the same lines for code, a quote or a table. `markdown-it` and
 * `markdown-it-table` are pinned to the versions that the library depends on. Only maths,
 * which the library does not know, is read as in Obsidian.
 */
import MarkdownIt from "markdown-it";
import { markdownItTable } from "markdown-it-table";
import { ADDRESS_END } from "./sentinels";
import { changeRanges, type TextRange } from "./text";

const textParser = new MarkdownIt("commonmark", { html: false }).enable("strikethrough");
textParser.normalizeLinkText = (address) => address; // "%20" as a space would end it
const blockParser = new MarkdownIt("commonmark", { html: false });
blockParser.core.ruler.enableOnly(["normalize", "block"]);
const CAN_END_TEXT = { alt: ["paragraph", "reference", "blockquote"] };
blockParser.block.ruler.before("code", "masked_code", maskedCode, CAN_END_TEXT);
blockParser.block.ruler.before("fence", "maths", mathsBlock, CAN_END_TEXT);
blockParser.block.ruler.at("lheading", underlinedHeading);
blockParser.block.ruler.at("paragraph", paragraph);
addTableRule("markdown_table", firstRule(new MarkdownIt("zero").enable("table")));
addTableRule("library_table", libraryTable);

const isLibraryTable = firstRule(new MarkdownIt("zero").use(markdownItTable));
const readHeading = firstRule(new MarkdownIt("zero").enable("lheading"));

type BlockRule = (state: MarkdownIt.StateBlock, start: number, end: number, silent: boolean) => boolean;

/** The rule that was added to a parser which otherwise has only the one for paragraphs, the last of all. */
function firstRule(parser: MarkdownIt): BlockRule {
	return parser.block.ruler.getRules("")[0];
}

/**
 * As in the library, a line is only the header of a table when it starts no other block, and with only
 * dashes under it, it is a heading. But dashes further down make no heading of the table above them,
 * because wrapNestedBlocks takes that out before the library reads the text.
 */
function addTableRule(name: string, readTable: BlockRule): void {
	const rule: BlockRule = (state, start, end, silent) =>
		!/^-+$/.test(lineOf(state, start + 1)) && readTable(state, start, end, silent);
	blockParser.block.ruler.before("lheading", name, rule, { alt: ["paragraph", "reference"] });
}

/** Finds the tables that only the library knows, such as one whose header has fewer cells than the line under it. */
function libraryTable(state: MarkdownIt.StateBlock, start: number, end: number, silent: boolean): boolean {
	if (!isLibraryTable(state, start, end, true)) return false;
	if (silent) return true;
	const otherBlocks = state.md.block.ruler.getRules("blockquote");
	const isRow = (at: number) =>
		at < end &&
		state.sCount[at] >= state.blkIndent &&
		!isIndentedLikeCode(state, at) &&
		lineOf(state, at).includes("|") &&
		!otherBlocks.some((rule) => rule(state, at, end, true));
	let next = start + 2;
	while (isRow(next)) next++;
	// With 1 in place of 0, whatever follows would count as inside the table, because nothing closes it.
	state.push("table_open", "table", 0).map = [start, next];
	for (let row = start; row < next; row++) {
		if (row !== start + 1) state.push("tr_open", "tr", 0).map = [row, row + 1];
	}
	state.line = next;
	return true;
}

/** Start what stands for code while the text around it is read (see MaskedMarkdown). */
export const MASKED_SPAN = "\uE000";
export const MASKED_BLOCK = "\uE004";
/** What stands for a code block takes the whole line. Otherwise the author wrote that character. */
const MASKED_LINE = new RegExp(`^${MASKED_BLOCK}+(?:\\d+\uE001)?$`);

/** Ends the text above a masked code block, as the code itself does. */
function maskedCode(state: MarkdownIt.StateBlock, start: number, _end: number, silent: boolean): boolean {
	if (!MASKED_LINE.test(lineOf(state, start))) return false;
	if (!silent) state.line = start + 1;
	return true;
}

/** Exactly two dollar signs: "$, $$ or $$$" is about prices. */
export const MATHS_FENCE = String.raw`(?<![\\$])\$\$(?!\$)`;
const FENCE_IN_LINE = new RegExp(MATHS_FENCE);
const OPENING_FENCE = new RegExp(`^${MATHS_FENCE}(?!.*${MATHS_FENCE})`);
/** Maths within a paragraph. It has no code or mark in it, which are in private-use characters (\p{Co}). */
export const MATHS_IN_TEXT = String.raw`${MATHS_FENCE}(\P{Co}+?)${MATHS_FENCE}`;

/** The start of a code block, also in a list or quote. No maths goes on across one, although it does in Obsidian. */
const CODE_FENCE = /^(?:[-+*>\s]|\d+[.)])*(?:`{3}|~{3})/;

/**
 * Finds the maths that starts with a "$$" at the start of a line and ends with one at the end
 * of a line. As in Obsidian, its lines cannot be anything else, such as a list or indented code.
 * But a "$$" without a partner is text here, and a blank line can only be in maths whose
 * "$$" stand alone on their lines. Otherwise the price "$$" would take in what follows it.
 */
function mathsAt(state: MarkdownIt.StateBlock, start: number, end: number): { tex: string; next: number } | undefined {
	const opening = lineOf(state, start);
	// Private-use characters stand for code and marks, which are not in maths.
	const isMaths = OPENING_FENCE.test(opening) && !/\p{Co}/u.test(opening);
	if (!isMaths) return undefined;
	const container = Math.min(state.blkIndent, state.sCount[start]);
	const canHaveBlankLine = opening === "$$";
	let hasBlankLine = false;
	for (let at = start + 1; at < end; at++) {
		const line = lineOf(state, at);
		if (line === "") {
			if (!canHaveBlankLine) return undefined;
			hasBlankLine = true;
			continue;
		}
		if (state.sCount[at] < container || /\p{Co}/u.test(line) || CODE_FENCE.test(line)) return undefined;
		const closing = line.search(FENCE_IN_LINE);
		if (closing < 0) continue;
		if (closing !== line.length - 2 || (hasBlankLine && closing > 0)) return undefined;
		const between = state.getLines(start + 1, at, state.sCount[start], true);
		return { tex: `${opening.slice(2)}\n${between}${line.slice(0, closing)}`.trim(), next: at + 1 };
	}
	return undefined;
}

function mathsBlock(state: MarkdownIt.StateBlock, start: number, end: number, silent: boolean): boolean {
	if (isIndentedLikeCode(state, start) || !mathsAt(state, start, end)) return false;
	return silent || paragraph(state, start, end);
}

/** Code spans in one paragraph, by CommonMark's rules: a backslash only escapes the opening backtick. */
export function codeSpans(text: string): TextRange[] {
	const spans: TextRange[] = [];
	const run = /\\[\s\S]|`+/g;
	for (let opener = run.exec(text); opener; opener = run.exec(text)) {
		if (opener[0][0] === "\\") continue;
		const closer = new RegExp(`(?<!\`)${opener[0]}(?!\`)`, "g");
		closer.lastIndex = run.lastIndex;
		if (!closer.exec(text)) continue;
		spans.push({ start: opener.index, end: closer.lastIndex });
		run.lastIndex = closer.lastIndex;
	}
	return spans;
}

/** A comment that starts on a line of its own, or dashes under a heading or table. */
const ENDS_TEXT = /^(?:%%$|(?=.*(?:--|==|-:?\s*\||\|\s*:?-))[-=|:\s]+$)/;
/** The end of a formula right before its "$$". A price has a space, a bracket or dots there. */
const FORMULA_END = /(?:[\p{L}\p{N})\]}'][.,;]?|\} )$/u;

/**
 * Finds the line that ends maths which opens within a line of text, as in "The loss is $$", "+ x", "$$".
 * Nothing in that maths can be another block either. Its "$$" starts a line or touches the formula, as
 * in "x$$", but not in code or a comment, which are still in the text for some of the readers.
 */
function closingLine(state: MarkdownIt.StateBlock, first: number, line: number, end: number): number | undefined {
	if (!FENCE_IN_LINE.test(lineOf(state, line))) return undefined;
	const container = Math.min(state.blkIndent, state.sCount[line]);
	for (let at = line + 1; at < end && !state.isEmpty(at); at++) {
		const text = lineOf(state, at);
		if (CODE_FENCE.test(text) || ENDS_TEXT.test(text)) return undefined;
		if (state.sCount[at] < container && !goesOn(state, at, end)) return undefined;
		const fence = text.search(FENCE_IN_LINE);
		if (fence < 0) continue;
		const before = text.slice(0, fence);
		const hasOther = /[`\p{Co}]|<!--/u.test(before) || `${textBetween(state, line, at)}${before}`.includes("%%");
		const canClose = fence === 0 || (FORMULA_END.test(before) && !hasOther);
		return canClose && endsInMaths(textBetween(state, first, at)) ? at : undefined;
	}
	return undefined;
}

/**
 * Whether a text ends within maths, as in "The loss is $$" with "x" on the next line. The dollar signs
 * are a price when nothing is after them, or when code or a comment is.
 */
function endsInMaths(text: string): boolean {
	const parts = changeRanges(text, codeSpans(text), () => MASKED_SPAN)
		.replace(new RegExp(MATHS_IN_TEXT, "gu"), " ")
		.split(FENCE_IN_LINE);
	const last = parts[parts.length - 1];
	return parts.length > 1 && /\S/.test(last) && !/\p{Co}|<!--|%%[^]*%%/u.test(last);
}

/** Dashes under a text make a heading of it, but not a "-" or "=" in maths that opens within the text. */
function underlinedHeading(state: MarkdownIt.StateBlock, start: number, end: number, silent: boolean): boolean {
	for (let line = start; line === start || goesOn(state, line, end); line++) {
		if (closingLine(state, start, line, end) !== undefined) return readHeading(state, start, line, silent);
	}
	return readHeading(state, start, end, silent);
}

function isIndentedLikeCode(state: MarkdownIt.StateBlock, line: number): boolean {
	return state.sCount[line] - state.blkIndent > 3;
}

/**
 * Reads a paragraph, which ends after maths, as in Obsidian. The library gets a mark in place of the
 * maths, and takes the next line for more text of the paragraph unless there is a gap. A gap would make
 * code of a line that is indented like it, and end the list or quote around the maths before a line
 * that is not indented as far. So the paragraph goes on with those.
 */
function paragraph(state: MarkdownIt.StateBlock, start: number, end: number): boolean {
	const add = (type: string, first: number, content: string) => {
		const token = state.push(type, "", 0);
		token.map = [first, state.line];
		token.content = content;
		return token;
	};
	state.line = start;
	do {
		const first = state.line;
		const maths = mathsAt(state, first, end);
		if (maths) {
			state.line = maths.next;
			const needsGap = state.sCount[state.line] >= state.blkIndent && !isIndentedLikeCode(state, state.line);
			add("maths", first, maths.tex).meta = { needsGap };
			if (needsGap) break;
		} else {
			let last = first;
			for (;;) {
				const closing = closingLine(state, first, last, end);
				if (closing !== undefined) last = closing;
				else if (goesOn(state, last + 1, end) && !mathsAt(state, last + 1, end)) last++;
				else break;
			}
			state.line = last + 1;
			state.push("paragraph_open", "p", 0);
			add("inline", first, textBetween(state, first, state.line));
		}
	} while (goesOn(state, state.line, end));
	return true;
}

/** Whether a line belongs to the paragraph above it, as text or as maths. */
function goesOn(state: MarkdownIt.StateBlock, line: number, end: number): boolean {
	if (line >= end || state.isEmpty(line)) return false;
	if (state.sCount[line] < 0 || mathsAt(state, line, end)) return true; // below 0: a line of a quote without the ">"
	const { parentType } = state;
	state.parentType = "paragraph"; // for the rules of the other blocks
	const isOtherBlock = state.md.block.ruler.getRules("paragraph").some((rule) => rule(state, line, end, true));
	state.parentType = parentType;
	return !isOtherBlock;
}

/** Some lines without the indentation of the container around them. */
function textBetween(state: MarkdownIt.StateBlock, first: number, next: number): string {
	return state.getLines(first, next, state.blkIndent, false);
}

/** The text of a line, without the containers around it. */
function lineOf(state: MarkdownIt.StateBlock, at: number): string {
	return state.src.slice(state.bMarks[at] + state.tShift[at], state.eMarks[at]).trimEnd();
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

/** `[!type|metadata]- title`, where a "+" or "-" makes the callout foldable. */
export const CALLOUT = /^[ \t]*\[!([^\]|[]+)(?:\|[^\]]*)?\]([+-]?)[ \t]*(.*?)[ \t]*$/;

/**
 * What holds the text of a note. A paragraph can also be a heading or the title of a callout, and
 * has the markers in front of it.
 */
export type TextBlock = TextRange &
	(
		| { kind: "paragraph" | "row" | "fenced" | "indented" }
		/** `needsGap`: whether the library needs an empty line after it, to end the paragraph there. */
		| { kind: "maths"; tex: string; needsGap: boolean }
	);

const TEXT_BLOCKS: Record<string, TextBlock["kind"]> = {
	inline: "paragraph",
	tr_open: "row",
	fence: "fenced",
	code_block: "indented",
	maths: "maths",
};

/** The text, the code and the maths of a note, in order. */
export function textBlocks(markdown: string): TextBlock[] {
	const lines = markdown.split("\n");
	const starts = [0];
	for (const line of lines) starts.push(starts[starts.length - 1] + line.length + 1);
	const tokens = blockParser.parse(markdown, {});
	return tokens.flatMap(({ type, map, content, meta }, at): TextBlock[] => {
		const kind = TEXT_BLOCKS[type];
		if (!kind || !map) return [];
		const [first, next] = map;
		const line = lines[first];
		const start = starts[first];
		const end = starts[next] - 1;
		if (kind === "fenced") return [{ kind, start: start + line.search(/`{3}|~{3}/), end }];
		if (kind === "indented") return [{ kind, start: start + containerPrefix(line).length, end }];
		if (kind === "maths") return [{ kind, start: start + line.indexOf("$$"), end, tex: content, ...meta }];
		const canHaveTitle = kind === "paragraph" && tokens[at - 2]?.type === "blockquote_open" && next > first + 1;
		if (!canHaveTitle || !CALLOUT.test(content.split("\n", 1)[0])) return [{ kind, start, end }];
		const body = starts[first + 1];
		return [
			{ kind, start, end: body - 1 },
			{ kind, start: body, end },
		];
	});
}

/** The lines that are rows of a table. */
function tableRows(markdown: string): ReadonlySet<number> {
	if (!markdown.includes("|")) return new Set();
	return new Set(linesOf(blockParser.parse(markdown, {}), "tr_open").map(({ start }) => start));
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

/** How wide a container prefix is. */
export function columnsOf(prefix: string): number {
	return withSpaces(prefix).length;
}

/** A container prefix with spaces for its tabs. A tab goes to the next multiple of four. */
function withSpaces(prefix: string): string {
	let out = "";
	for (const char of prefix) out += char === "\t" ? " ".repeat(4 - (out.length % 4)) : char;
	return out;
}

/**
 * The text with spaces in front of each line in place of tabs, so that the lines keep their distance when
 * all are indented. In code between fences, only tabs that belong to the list around it are replaced.
 */
export function withoutLeadingTabs(markdown: string): string {
	if (!markdown.includes("\t")) return markdown;
	const lines = markdown.split("\n");
	const fences = linesOf(blockParser.parse(markdown, {}), "fence");
	return lines
		.map((line, at) => {
			const fence = fences.find(({ start, end }) => start < at && at < end);
			const prefix = fence
				? indentUpTo(/^[ \t]*/.exec(line)![0], columnsOf(containerPrefix(lines[fence.start])))
				: containerPrefix(line);
			return withSpaces(prefix) + line.slice(prefix.length);
		})
		.join("\n");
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

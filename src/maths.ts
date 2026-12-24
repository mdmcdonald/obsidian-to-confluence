/**
 * Finds Obsidian's maths, `$...$` and `$$...$$`, and marks it for the storage format
 * converter, so that the library leaves it alone.
 */
import { containerPrefix, indentLike, mapTableRows } from "./markdownBlocks";
import { encodeMark } from "./sentinels";

/** Characters `start` up to, but not including, `end`. */
export interface TextRange {
	start: number;
	end: number;
}

/** The address of a link, `<https://...>`, and an address in the text. A dollar sign in one is no maths. */
const ADDRESS = String.raw`\]\((?:<[^<>\n]*>|(?:[^\s()<]|\([^\s()]*\))+)|<[a-zA-Z][a-zA-Z0-9+.-]*:[^\s<>]*>|https?:\/\/[^\s<>|\p{Co}]+`;
/** Exactly two dollar signs: "$, $$ or $$$" is about prices. */
const FENCE = String.raw`(?<![\\$])\$\$(?!\$)`;
/** `\{` and such, and `\$`, which does not end the maths. */
const ESCAPED = String.raw`\\[^\n\p{Co}]`;
/**
 * In a table, a "|" is the end of the cell. The two of `$|x|$` are not, although Obsidian
 * wants them escaped.
 */
const IN_CELL = String.raw`${ESCAPED}|[^$|\\\n\p{Co}]|\|(?=\S)[^$|\n\p{Co}]*(?<=\S)\|`;

/** The start of a line, with the markers of the lists it is in. */
const LINE_START = String.raw`(?<=^[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)*)`;

/**
 * A blank line can only be in maths that starts and ends on lines of its own, so that a
 * stray "$$" does not take in the paragraphs after it. No maths can contain code or a
 * mark, which are in private-use characters (\p{Co}).
 */
const MATHS_LINES = String.raw`(?=\$)${LINE_START}${FENCE}([ \t]*\n\P{Co}*?\n[ \t]*)${FENCE}`;
const MATHS_IN_PARAGRAPH = String.raw`${FENCE}((?:(?!\n[ \t]*\n)\P{Co})+?)${FENCE}`;
const BLOCK_MATHS = new RegExp(`${ADDRESS}|${MATHS_LINES}|${MATHS_IN_PARAGRAPH}`, "gmu");
const BLOCK_MATHS_IN_ROW = new RegExp(`${ADDRESS}|${FENCE}((?:${IN_CELL})+?)${FENCE}`, "gu");
/** No space just inside the dollar signs, and all on one line. */
const INLINE_MATHS = new RegExp(
	String.raw`${ADDRESS}|(?<!\\)\$(?![\s$])((?:${ESCAPED}|[^$\\\n\p{Co}])+?)(?<!\s)\$`,
	"gu",
);
/** Not `| Cost ($)|Units|Price ($) |` either. */
const INLINE_MATHS_IN_ROW = new RegExp(String.raw`${ADDRESS}|(?<!\\)\$(?![\s$)])((?:${IN_CELL})+?)(?<!\s)\$`, "gu");

/** `$5k-$10k`: the closing dollar sign belongs to the next amount. */
function isMoney(content: string, next: string | undefined): boolean {
	return /^\d/.test(content) && /^\d/.test(next ?? "");
}

/** `$` in the text of one link and in that of the next: `[a $](x) [b $](y)`. */
function endsLink(content: string): boolean {
	return /^[^[]*\](?:\]|\()/.test(content);
}

interface BlockMaths extends TextRange {
	tex: string;
	/** The indentation and the list markers of the line it starts on. */
	prefix: string;
	/** Whether that line starts with a ">". A blank line in the quote does so too, and one after it does not. */
	isInQuote: boolean;
}

/** Whether a list item ends, and another one starts, in what follows the first line of one. */
function leavesListItem(text: string, prefix: string): boolean {
	if (prefix.trim() === "") return false;
	return text.split("\n").some((line) => {
		const marker = containerPrefix(line);
		return marker.trim() !== "" && marker.search(/\S/) < prefix.length;
	});
}

function findBlockMaths(text: string): BlockMaths[] {
	const found: BlockMaths[] = [];
	const pattern = new RegExp(BLOCK_MATHS);
	for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
		const { 0: maths, 1: lines, 2: short, index: start } = match;
		const tex = lines ?? short;
		if (tex === undefined) continue; // an address
		const before = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
		const prefix = containerPrefix(before);
		if (leavesListItem(tex, prefix)) pattern.lastIndex = start + 2;
		else
			found.push({ start, end: start + maths.length, tex, prefix, isInQuote: before.startsWith(">", prefix.length) });
	}
	return found;
}

/** Where the maths is that stands on lines of its own, in text without code. */
export function blockMathsRanges(text: string): TextRange[] {
	return findBlockMaths(text);
}

/** Mark the maths that stands on lines of its own, except in quotes, whose lines still have their ">". */
export function markBlockMaths(text: string): string {
	return text.includes("$$") ? mapTableRows(text, blockMathsInRow, blockMathsOutsideTables) : text;
}

function blockMathsOutsideTables(text: string): string {
	let out = "";
	let next = 0;
	for (const { start, end, tex, prefix, isInQuote } of findBlockMaths(text)) {
		if (isInQuote) continue;
		const lines = tex.split(`\n${indentLike(prefix)}`);
		out += text.slice(next, start) + encodeMark({ mathsBlock: lines.join("\n").trim() });
		next = end;
	}
	return out + text.slice(next);
}

function blockMathsInRow(row: string): string {
	return row.replace(BLOCK_MATHS_IN_ROW, (whole, maths: string | undefined) =>
		maths === undefined ? whole : encodeMark({ mathsBlock: withoutEscapedBars(maths).trim() }),
	);
}

/** In a table, `\|` is how to write a "|". */
function withoutEscapedBars(maths: string): string {
	return maths.replace(/\\\|/g, "|");
}

export function markMaths(text: string): string {
	return mapTableRows(
		markBlockMaths(text),
		(row) => markInlineMaths(row, INLINE_MATHS_IN_ROW, withoutEscapedBars),
		(rest) => markInlineMaths(rest, INLINE_MATHS, (maths) => maths),
	);
}

function markInlineMaths(text: string, pattern: RegExp, tex: (maths: string) => string): string {
	return text.replace(pattern, (whole, maths: string | undefined, at: number) => {
		if (maths === undefined || isMoney(maths, text[at + whole.length]) || endsLink(maths)) return whole;
		return encodeMark({ maths: tex(maths) });
	});
}

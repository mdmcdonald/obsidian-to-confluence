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

/**
 * A blank line can only be in maths that starts and ends on lines of its own, so that a
 * stray "$$" does not take in the paragraphs after it. No maths can contain code or a
 * mark, which are in private-use characters (\p{Co}).
 */
const BLOCK_MATHS = new RegExp(
	String.raw`${ADDRESS}|${FENCE}(?:([ \t]*\n\P{Co}*?\n[ \t]*)|((?:(?!\n[ \t]*\n)\P{Co})+?))${FENCE}`,
	"gu",
);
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

/** Where the maths is that stands on lines of its own, in text without code. */
export function blockMathsRanges(text: string): TextRange[] {
	return [...text.matchAll(BLOCK_MATHS)]
		.filter(([, lines, short]) => (lines ?? short) !== undefined)
		.map(({ 0: maths, index }) => ({ start: index, end: index + maths.length }));
}

/** Mark the maths that stands on lines of its own, except in quotes, whose lines still have their ">". */
export function markBlockMaths(text: string): string {
	return text.includes("$$") ? mapTableRows(text, blockMathsInRow, blockMathsOutsideTables) : text;
}

function blockMathsOutsideTables(text: string): string {
	return text.replace(BLOCK_MATHS, (whole, lines: string | undefined, short: string | undefined, at: number) => {
		const maths = lines ?? short;
		if (maths === undefined) return whole;
		const before = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
		const prefix = containerPrefix(before);
		if (before.startsWith(">", prefix.length)) return whole;
		return encodeMark({
			mathsBlock: maths
				.split(`\n${indentLike(prefix)}`)
				.join("\n")
				.trim(),
		});
	});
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

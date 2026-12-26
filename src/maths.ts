/**
 * Finds Obsidian's maths, `$...$` and `$$...$$`, and marks it for the storage format
 * converter, so that the library leaves it alone.
 */
import { MATHS_FENCE, MATHS_IN_TEXT, textBlocks } from "./markdownBlocks";
import { encodeMark } from "./sentinels";
import { changeRanges, type TextRange } from "./text";

/** The address of a link, `<https://...>`, and an address in the text. A dollar sign in one is no maths. */
const ADDRESS = String.raw`\]\((?:<[^<>\n]*>|(?:[^\s()<]|\([^\s()]*\))+)|<[a-zA-Z][a-zA-Z0-9+.-]*:[^\s<>]*>|https?:\/\/[^\s<>|\p{Co}]+`;
/** `\{` and such, and `\$`, which does not end the maths. */
const ESCAPED = String.raw`\\[^\n\p{Co}]`;
/**
 * In a table, a "|" is the end of the cell. The two of `$|x|$` are not, although Obsidian
 * wants them escaped.
 */
const IN_CELL = String.raw`${ESCAPED}|[^$|\\\n\p{Co}]|\|(?=\S)[^$|\n\p{Co}]*(?<=\S)\|`;

const BLOCK_MATHS = new RegExp(`${ADDRESS}|${MATHS_IN_TEXT}`, "gu");
const BLOCK_MATHS_IN_ROW = new RegExp(`${ADDRESS}|${MATHS_FENCE}((?:${IN_CELL})+?)${MATHS_FENCE}`, "gu");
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

/** Mark the maths in a text without code. */
export function markMaths(text: string): string {
	if (!text.includes("$")) return text;
	return changeRanges(text, textBlocks(text), (part, block) => {
		if (block.kind === "maths") {
			const mark = encodeMark({ mathsBlock: block.tex });
			return block.needsGap ? `${mark}\n` : mark;
		}
		if (block.kind === "paragraph") return markIn(part, BLOCK_MATHS, INLINE_MATHS, withoutIndentation);
		if (block.kind === "row") return markIn(part, BLOCK_MATHS_IN_ROW, INLINE_MATHS_IN_ROW, withoutEscapedBars);
		return part;
	});
}

function markIn(text: string, blockMaths: RegExp, inlineMaths: RegExp, texOf: (maths: string) => string): string {
	return text
		.replace(blockMaths, (whole, maths: string | undefined) =>
			maths === undefined ? whole : encodeMark({ mathsBlock: texOf(maths).trim() }),
		)
		.replace(inlineMaths, (whole, maths: string | undefined, at: number, all: string) => {
			if (maths === undefined || isMoney(maths, all[at + whole.length]) || endsLink(maths)) return whole;
			return encodeMark({ maths: texOf(maths) });
		});
}

function withoutIndentation(maths: string): string {
	return maths.replace(/\n[ \t]+/g, "\n");
}

/** In a table, `\|` is how to write a "|". */
function withoutEscapedBars(maths: string): string {
	return maths.replace(/\\\|/g, "|");
}

/** Where a text without code has maths between two "$$". */
export function blockMathsIn(text: string): TextRange[] {
	if (!text.includes("$$")) return [];
	return textBlocks(text).flatMap((block): TextRange[] => {
		if (block.kind === "maths") return [block];
		if (block.kind !== "paragraph" && block.kind !== "row") return [];
		const pattern = block.kind === "row" ? BLOCK_MATHS_IN_ROW : BLOCK_MATHS;
		return Array.from(text.slice(block.start, block.end).matchAll(pattern))
			.filter(([, maths]) => maths !== undefined)
			.map(({ 0: whole, index }) => ({ start: block.start + index, end: block.start + index + whole.length }));
	});
}

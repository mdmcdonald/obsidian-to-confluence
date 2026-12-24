/**
 * Finds Obsidian's maths, `$...$` and `$$...$$`, and marks it for the storage format
 * converter, so that the library leaves it alone.
 */
import { containerPrefix, indentLike } from "./markdownBlocks";
import { encodeMark } from "./sentinels";

/**
 * A blank line can only be in maths that starts and ends on lines of its own, so that a
 * stray "$$" does not take in the paragraphs after it. No maths can contain code or a
 * mark, which are in private-use characters (\p{Co}).
 */
const BLOCK_MATHS = /\$\$(?:([ \t]*\n\P{Co}*?\n[ \t]*)|((?:(?!\n[ \t]*\n)\P{Co})+?))\$\$/gu;
/** No space just inside the dollar signs, and all on one line. */
const INLINE_MATHS = /(?<!\\)\$([^\s$\p{Co}](?:[^$\n\p{Co}]*[^\s$\p{Co}])?)\$/gu;

/** `$5k-$10k`: the closing dollar sign belongs to the next amount. */
function isMoney(content: string, next: string | undefined): boolean {
	return /^\d/.test(content) && /^\d/.test(next ?? "");
}

/** `$` in the text of one link and in that of the next: `[a $](x) [b $](y)`. */
function endsLink(content: string): boolean {
	return /^[^[]*\](?:\]|\()/.test(content);
}

export function markMaths(text: string): string {
	return text
		.replace(BLOCK_MATHS, (_maths, lines: string | undefined, short: string | undefined, at: number) => {
			const before = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
			const indent = `\n${indentLike(containerPrefix(before))}`;
			return encodeMark({ mathsBlock: (lines ?? short ?? "").split(indent).join("\n").trim() });
		})
		.replace(INLINE_MATHS, (maths: string, content: string, at: number, whole: string) =>
			isMoney(content, whole[at + maths.length]) || endsLink(content) ? maths : encodeMark({ maths: content }),
		);
}

/**
 * Rewrites a note's Obsidian syntax into Markdown that the publishing library
 * reads correctly. The library only knows CommonMark, tables and `~~strike~~`.
 */
import { rewriteEmbeds, rewriteMarkdownLinks, rewriteWikilinks, type PageLinks, type ReportLink } from "./linkSyntax";
import { containerPrefix, MaskedMarkdown } from "./markdownBlocks";
import { markMaths } from "./maths";
import { wrapNestedBlocks } from "./nestedBlocks";
import { plainText } from "./plainText";
import { unwrapQuotes } from "./quoteBlocks";
import { INVISIBLE, readable } from "./sentinels";

/** `%%...%%` and `<!-- ... -->`, which Obsidian does not show to a reader. */
const COMMENTS = /(?:(?:%%[\s\S]*?%%|<!--[\s\S]*?-->)([ \t]*))+/g;

function withoutComments(text: string): string {
	return text.replace(COMMENTS, (comments: string, space: string, at: number) => {
		const before = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
		if (containerPrefix(before) !== before) return space;
		// The space after a comment at the start of a line would indent the line, and a
		// list item that starts with an empty line ends there.
		const isEmptyItem = before.trim() !== "" && text[at + comments.length] === "\n";
		return isEmptyItem ? INVISIBLE : "";
	});
}

/**
 * The mark of a footnote's text. The library knows no footnotes, takes `[^1]: word`
 * for the address of a link, and leaves it out.
 */
const FOOTNOTE = /(?<!\\)\[(?=\^[^\]\n]+\]:)/g;

const TABLE_ROW = /^.*\|.*\|.*$/gm;
/** What starts a quote, a list, a heading or a rule at the start of a line, and so in the library also in a cell. */
const CELL_START = /((?<!\\)\|[\t ]*)(>|#{1,6}(?=\s)|[-+*](?=\s|\|)|-{3}|\d{1,9}(?=[.)]\s))/g;

/** Keep the text of a table cell, such as `>= 0.95` or `2. Test`, as it is. */
function escapeCellStarts(text: string): string {
	return text.replace(TABLE_ROW, (row) => {
		if (/^[\s|:-]+$/.test(row)) return row; // the line under the header
		return row.replace(CELL_START, (_start, before: string, marker: string) =>
			/^\d/.test(marker) ? `${before}${marker}\\` : `${before}\\${marker}`,
		);
	});
}

/** @param markdown the note's text without its frontmatter. */
export function preprocessMarkdown(markdown: string, links: PageLinks, report: ReportLink): string {
	const note = new MaskedMarkdown(unwrapQuotes(markdown));
	const pass = { links, report, read: (label: string) => plainText(readable(note.reveal(label))) };
	// Comments go first, so that nothing in them is published or reported, and maths
	// goes before links, because `x[i](t)` looks like one.
	let text = withoutComments(note.text);
	text = markMaths(text.replace(FOOTNOTE, "\\["));
	text = rewriteEmbeds(text, pass);
	text = rewriteWikilinks(text, pass);
	text = rewriteMarkdownLinks(text, pass);
	return wrapNestedBlocks(note.reveal(escapeCellStarts(text)));
}

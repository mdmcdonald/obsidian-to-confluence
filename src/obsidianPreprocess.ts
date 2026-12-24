/**
 * Rewrites a note's Obsidian syntax into Markdown that the publishing library
 * reads correctly. The library only knows CommonMark, tables and `~~strike~~`.
 */
import { withoutComments } from "./comments";
import {
	resolveReferences,
	rewriteEmbeds,
	rewriteMarkdownLinks,
	rewriteWikilinks,
	type LinkPass,
	type PageLinks,
	type ReportLink,
} from "./linkSyntax";
import { MaskedMarkdown } from "./maskedMarkdown";
import { markMaths } from "./maths";
import { protectTableCells, wrapNestedBlocks } from "./nestedBlocks";
import { plainText } from "./plainText";
import { unwrapQuotes } from "./quoteBlocks";
import { INVISIBLE, readable } from "./sentinels";

/**
 * The mark of a footnote's text. The library knows no footnotes, takes `[^1]: word`
 * for the address of a link, and leaves it out.
 */
const FOOTNOTE = /(?<!\\)\[(?=\^[^\]\n]+\]:)/g;

/** `\<b>`, `&lt;b>` and `\==`, which look like formatting once the library has read them. */
const ESCAPED_FORMATTING = /\\(?:<(?=\/?[a-z])|=(?=\\?=))|&lt;(?=\/?[a-z])|\\[\s\S]/gi;

function keepEscapes(text: string): string {
	return text.replace(ESCAPED_FORMATTING, (escaped) => (/[<=;]$/.test(escaped) ? escaped + INVISIBLE : escaped));
}

/** An address with a mark or code in the same word, which the library would take for a part of it. */
const ADDRESS_BEFORE_MARK =
	/(?<!\]\(<?|\p{L})(https?:\/\/[^\s<>()[\]|\p{Co}\u2E28]*[^\s<>()[\]|\p{Co}\u2E28.,;:!?'"*_~])(?=[^\s<>\p{Co}\u2E28]*[\p{Co}\u2E28])/gu;

/** Three backticks that start no code block, because there are more in their line. Marks take those away. */
const LITERAL_FENCE = /(?<=^[ \t]*(?:(?:[-+*]|\d+[.)])[ \t]+)*)(?=`{3})/gm;

/** @param markdown the note's text without its frontmatter. */
export function preprocessMarkdown(markdown: string, links: PageLinks, report: ReportLink): string {
	// Comments go first, so that nothing in them is published or reported, and maths
	// goes before links, because `x[i](t)` looks like one.
	const note = new MaskedMarkdown(unwrapQuotes(withoutComments(markdown)));
	const asWritten = (piece: string) => readable(note.reveal(piece));
	const pass: LinkPass = {
		links,
		report: (kind, target, detail) => report(kind, asWritten(target), detail && asWritten(detail)),
		read: (label) => plainText(asWritten(label)),
	};
	let text = markMaths(note.text.replace(FOOTNOTE, "\\["));
	text = rewriteEmbeds(text, pass);
	text = rewriteWikilinks(text, pass);
	text = rewriteMarkdownLinks(resolveReferences(text), pass);
	text = keepEscapes(text.replace(ADDRESS_BEFORE_MARK, "<$1>").replace(LITERAL_FENCE, INVISIBLE));
	return wrapNestedBlocks(note.revealWithMarks(protectTableCells(text)));
}

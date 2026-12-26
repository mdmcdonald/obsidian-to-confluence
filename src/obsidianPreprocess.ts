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
import { hasAddress, LINE_START, textBlocks } from "./markdownBlocks";
import { MaskedMarkdown, outsideCode } from "./maskedMarkdown";
import { markMaths } from "./maths";
import { wrapNestedBlocks } from "./nestedBlocks";
import { plainText } from "./plainText";
import { unwrapQuotes } from "./quoteBlocks";
import { ADDRESS_END, INVISIBLE, readable } from "./sentinels";
import { changeRanges, excerpt } from "./text";

/**
 * The mark of a footnote's text. The library knows no footnotes, takes `[^1]: word`
 * for the address of a link, and leaves it out.
 */
const FOOTNOTE = /(?<!\\)\[(?=\^[^\]\n]+\]:)/g;

function escapeFootnotes(markdown: string): string {
	return markdown.includes("[^") ? outsideCode(markdown, (text) => text.replace(FOOTNOTE, "\\[")) : markdown;
}

/** `\<b>`, `&lt;b>` and `\==`, which look like formatting once the library has read them. */
const ESCAPED_FORMATTING = /\\(?:<(?=\/?[a-z])|=(?=\\?=))|&lt;(?=\/?[a-z])|\\[\s\S]/gi;

function keepEscapes(text: string): string {
	return text.replace(ESCAPED_FORMATTING, (escaped) => (/[<=;]$/.test(escaped) ? escaped + INVISIBLE : escaped));
}

const WORD_BEFORE_MARK = /(?<![^\s\p{Co}\u2E28\u2E29])[^\s\p{Co}\u2E28\u2E29]+(?=[\p{Co}\u2E28])/gu;

/**
 * The library would take a mark or code directly after an address for a part of it.
 * Asterisks and the like in between are formatting, which must stay next to the mark.
 */
function endAddresses(text: string): string {
	return text.replace(WORD_BEFORE_MARK, (word) =>
		hasAddress(word) ? word.replace(/(?<![*_~=])[*_~=]*$/, `${ADDRESS_END}$&`) : word,
	);
}

/** `//server/share`, which the library makes a link of that leads nowhere. */
const NETWORK_PATH = /(?<=^|\s)\/\/(?=[\p{L}\p{N}])/gmu;

/** What is left of images is only text, but the library gives up a note with an image in it. */
const NOT_AN_IMAGE = /\\[^]|!(?=\[)/g;

/** Three backticks that start no code block, because there are more in their line. Marks take those away. */
const LITERAL_FENCE = new RegExp(`${LINE_START}(?=\`{3})`, "gm");

const LEFTOVER_BACKTICK = /<[a-z][a-z0-9+.-]*:[^\s<>]*>|\\[^]|`/gi;

/**
 * The backticks that are left start no code. But a mark for block maths can join the paragraphs
 * around it (see `needsGap` in markdownBlocks.ts), and the library would pair one before it with
 * one after it. Those in a table stay, because the library finds the cells by them, and so do
 * those in an address.
 */
function escapeBackticks(text: string): string {
	if (!text.includes("`")) return text;
	return changeRanges(text, textBlocks(text), (part, { kind }) =>
		kind === "paragraph" ? part.replace(LEFTOVER_BACKTICK, (found) => (found === "`" ? "\\`" : found)) : part,
	);
}

/** @param markdown the note's text without its frontmatter. */
export function preprocessMarkdown(markdown: string, links: PageLinks, report: ReportLink): string {
	// Comments go first, so that nothing in them is published or reported, and maths
	// goes before links, because `x[i](t)` looks like one.
	const visible = withoutComments(escapeFootnotes(markdown), (comment) =>
		report("comment-not-closed", excerpt(comment)),
	);
	const note = new MaskedMarkdown(unwrapQuotes(visible));
	const asWritten = (piece: string) => readable(note.reveal(piece));
	const pass: LinkPass = {
		links,
		report: (kind, target, detail) => report(kind, asWritten(target), detail && asWritten(detail)),
		read: (label) => plainText(asWritten(label)),
	};
	let text = markMaths(note.text);
	text = rewriteEmbeds(text, pass);
	text = rewriteWikilinks(text, pass);
	text = rewriteMarkdownLinks(
		resolveReferences(text, (piece) => note.reveal(piece)),
		pass,
	);
	// After the links, because the name of a file can have a backtick too.
	text = escapeBackticks(text)
		.replace(NOT_AN_IMAGE, (found) => (found === "!" ? "!\\" : found))
		.replace(NETWORK_PATH, `/${INVISIBLE}/`)
		.replace(LITERAL_FENCE, INVISIBLE);
	text = endAddresses(keepEscapes(text));
	return wrapNestedBlocks(note.revealWithMarks(text));
}

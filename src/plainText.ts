import MarkdownIt from "markdown-it";

const { unescapeAll } = new MarkdownIt().utils;

/** The HTML tags that work in a note and in Confluence, as long as they have no attributes. */
export const INLINE_TAGS: ReadonlySet<string> = new Set([
	"br",
	"sub",
	"sup",
	"b",
	"strong",
	"i",
	"em",
	"u",
	"s",
	"del",
	"ins",
	"kbd",
	"abbr",
	"mark",
	"small",
	"cite",
	"q",
	"var",
	"samp",
]);

/** `&amp;`, `&#38;` or `&#x26;`. */
const ENTITY = /&#?\w+;/g;

/** Put the character in place of each HTML entity. */
export function decodeEntities(text: string): string {
	return text.replace(ENTITY, (entity) => unescapeAll(entity));
}

/**
 * What a reader sees of a short piece of Markdown, for the places in Confluence
 * that take plain text only: page titles, link texts, macro titles and anchors.
 */
export function plainText(markdown: string): string {
	// Code and escaped characters are literal, so no rule below may touch them.
	const literals: string[] = [];
	const keep = (literal: string) => `\uE002${literals.push(literal) - 1}\uE003`;
	return (
		markdown
			.replace(
				/\\([!-/:-@[-`{-~])|(?<!`)(`+)(?!`)([\s\S]*?[^`])\2(?!`)/g,
				(_match, escaped: string | undefined, _ticks, code: string) => keep(escaped ?? code.trim()),
			)
			.replace(ENTITY, (entity) => keep(unescapeAll(entity)))
			.replace(/<\/?([a-z][a-z0-9]*)\s*\/?>/gi, (tag, name: string) => {
				if (!INLINE_TAGS.has(name.toLowerCase())) return tag;
				return name.toLowerCase() === "br" ? " " : "";
			})
			.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
			.replace(/!?\[([^\][]*)\]\([^()]*(?:\([^()]*\)[^()]*)*\)/g, "$1")
			.replace(/\$([^\s$](?:[^$]*[^\s$])?)\$/g, "$1")
			.replace(/(\*\*|~~|==)(?=\S)([\s\S]*?\S)\1/g, "$2")
			// A single "*" or "_" is only formatting at the edge of a word: not in 2*3*4 or my_file_name.
			.replace(/(?<![\p{L}\p{N}*])\*(?=\S)([^*]*[^\s*])\*(?![\p{L}\p{N}*])/gu, "$1")
			.replace(/(?<![\p{L}\p{N}_])(__?)(?=\S)([^_]*[^\s_])\1(?![\p{L}\p{N}_])/gu, "$2")
			.replace(/\uE002(\d+)\uE003/g, (_placeholder, index: string) => literals[Number(index)])
			.trim()
	);
}

/** Write plain text as Markdown that reads the same. */
export function escapeMarkdown(text: string): string {
	return text.replace(/[\\`*_[\]<>$|~=&]/g, "\\$&");
}

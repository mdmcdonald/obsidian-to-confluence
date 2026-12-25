/**
 * Takes quotes and callouts apart before the library sees them.
 *
 * The library drops a whole quote or callout, without a word, when it holds
 * something that Confluence Cloud does not allow there, such as a table or code,
 * and never returns from a callout with an image in its text. So each one becomes a
 * paragraph that marks its start, its content without the ">", and a paragraph that
 * marks its end. The storage format converter puts them back together.
 */
import { containerPrefix, indentLike, indentUpTo, missingFence, outermostQuotes } from "./markdownBlocks";
import { outsideCode } from "./maskedMarkdown";
import { markBlockMaths } from "./maths";
import { plainText } from "./plainText";
import { encodeMark, type QuoteMark } from "./sentinels";

/** Obsidian's callout types, by the Confluence macro that comes closest. Every other type becomes "info". */
const MACRO_TYPES: Record<string, readonly string[]> = {
	note: ["note", "todo", "question", "help", "faq", "important"],
	tip: ["tip", "hint", "success", "check", "done"],
	warning: ["warning", "caution", "attention", "failure", "fail", "missing", "danger", "error", "bug"],
};

function calloutMacro(type: string): string {
	const name = type.trim().toLowerCase();
	return Object.keys(MACRO_TYPES).find((macro) => MACRO_TYPES[macro].includes(name)) ?? "info";
}

/** `[!type|metadata]- title`, where a "+" or "-" makes the callout foldable. */
const CALLOUT = /^[ \t]*\[!([^\]|[]+)(?:\|[^\]]*)?\]([+-]?)[ \t]*(.*?)[ \t]*$/;
const LINK = /\]\(|\[\[/;

export function unwrapQuotes(markdown: string): string {
	if (!markdown.includes(">")) return markdown;
	// A line of maths can start with ">".
	const text = markdown.includes("$$") ? outsideCode(markdown, markBlockMaths) : markdown;
	const lines = text.split("\n");
	const out: string[] = [];
	let next = 0;
	for (const { start, end, listIndent, isBelowMarker } of outermostQuotes(text)) {
		const quote = lines.slice(start, end);
		// An item that starts with two empty lines ends there.
		if (isBelowMarker) quote[0] = `${lines[start - 1].trimEnd()} ${quote[0].trimStart()}`;
		out.push(...lines.slice(next, isBelowMarker ? start - 1 : start), ...unwrapQuote(quote, listIndent));
		next = end;
	}
	return [...out, ...lines.slice(next)].join("\n");
}

function unwrapQuote([first, ...rest]: string[], listIndent: number): string[] {
	// Only list markers can come before the ">" of an outermost quote. Without one, keep no
	// more whitespace than the list needs: with that of the quotes in it, it would make code.
	const before = containerPrefix(first);
	const prefix = before.trim() === "" ? indentUpTo(before, listIndent) : before;
	const indent = indentLike(prefix);
	const { mark, body } = readQuote([first.slice(before.length), ...rest].map(withoutQuoteMarker));
	const content = unwrapQuotes(body.join("\n")).split("\n");
	// The end of the quote also ends the code in it.
	const fence = missingFence(content.join("\n"));
	if (fence) content.push(fence);
	return [
		// A paragraph just before the quote must not run into the mark.
		...(prefix === indent ? [""] : []),
		prefix + encodeMark({ quote: mark }),
		"",
		...content.map((line) => (line.trim() === "" ? "" : indent + line)),
		"",
		indent + encodeMark({ quote: { kind: "end" } }),
		"",
	];
}

/** A paragraph in a quote may go on without the ">". */
function withoutQuoteMarker(line: string): string {
	const text = line.trimStart();
	if (!text.startsWith(">")) return text;
	return text.slice(1).replace(/^(?: |\t)/, (space) => (space === "\t" ? "  " : ""));
}

function readQuote(lines: string[]): { mark: QuoteMark; body: string[] } {
	const callout = CALLOUT.exec(lines[0]);
	if (!callout) return { mark: { kind: "quote" }, body: lines };
	const [, type, fold, givenTitle] = callout;
	const body = lines.slice(1);
	const isEmpty = body.every((line) => line.trim() === "");
	const title = plainText(givenTitle) || capitalised(type.trim());

	// A title cannot hold a link, and a callout is often nothing but its first line.
	const isContent = givenTitle !== "" && (isEmpty || LINK.test(givenTitle));
	if (isContent) body.unshift(givenTitle, "");
	if (fold) return { mark: { kind: "macro", macro: "expand", title }, body };
	return { mark: { kind: "macro", macro: calloutMacro(type), title: isContent ? undefined : title }, body };
}

function capitalised(word: string): string {
	return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

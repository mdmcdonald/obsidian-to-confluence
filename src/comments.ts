/**
 * `%%...%%` and `<!-- ... -->`, which a reader does not see in Obsidian.
 *
 * Obsidian's two views do not always agree on where a comment is. In the reading view, a
 * "%%" at the start of a line opens one that ends at the next "%%", or with the list item,
 * the quote or the note around it. In the middle of a line, it needs a second one on the
 * same line. The editor only counts: every second "%%" ends a comment. What either of them
 * hides stays off the page, unless there is one "%%" too many. The editor then hides the
 * wrong text from there on, so the reading view decides.
 */
import { containerEnd, containerPrefix } from "./markdownBlocks";
import { literalRanges } from "./maskedMarkdown";
import type { TextRange } from "./maths";
import { INVISIBLE } from "./sentinels";

interface Comment extends TextRange {
	/** Whether it has an end of its own. */
	isClosed: boolean;
}

/** What precedes the text of a quote. */
const QUOTE_PREFIX = /^(?:[ \t]*>)+ ?/;
/** What precedes the text of a line in lists and quotes. */
const CONTAINERS = /^(?:[ \t>]|(?:[-+*]|\d{1,9}[.)])(?=[ \t]))*/;
/** The end of bold text and such. */
const CLOSING_MARKS = /^[*_~=]+(?:[\s.,;:!?)\]]|$)/;

/** What is on a line before a place. */
function lineBefore(text: string, offset: number): string {
	return text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset);
}

/**
 * The text with other characters in some ranges, so that everything else stays in its place.
 * Each line of a range stays in the lists and quotes that the first one is in.
 */
function overwrite(text: string, ranges: readonly TextRange[], filler: string): string {
	let out = "";
	let next = 0;
	for (const { start, end } of ranges) {
		const { length } = CONTAINERS.exec(lineBefore(text, start))![0];
		const kept = new RegExp(`\\n[ \\t>]{0,${length}}|[^]`, "g");
		out += text.slice(next, start);
		out += text.slice(start, end).replace(kept, (piece) => (piece.startsWith("\n") ? piece : filler));
		next = end;
	}
	return out + text.slice(next);
}

/**
 * The comment that starts at `start`, or undefined when that is only text.
 *
 * @param visible the text without code and maths.
 */
function commentAt(start: number, text: string, visible: string): Comment | undefined {
	const isHtml = text.startsWith("<", start);
	const marker = isHtml ? "-->" : "%%";
	const found = text.indexOf(marker, start + 2);
	const closed = { start, end: found + marker.length, isClosed: true };
	const content = found < 0 ? "" : text.slice(start, found);
	if (found >= 0 && (isHtml || !content.includes("\n"))) return closed;

	const isPaired = !isHtml && visible.slice(start).split("%%").length % 2 === 1;
	if (found >= 0 && isPaired) return closed;
	const before = lineBefore(text, start).replace(QUOTE_PREFIX, "");
	const isBlock = containerPrefix(before) === before;
	if (!isBlock && (found < 0 || /\n[ \t]*\n/.test(content))) return undefined;
	const limit = containerEnd(text, start);
	if (found >= 0 && found < limit) return closed;
	return isBlock ? { start, end: limit, isClosed: false } : undefined;
}

/** Whether what follows a comment can be read differently without it. */
function changesWhatFollows({ start, end }: Comment, text: string, literals: readonly TextRange[]): boolean {
	const hasListOrQuote = /\n[ \t]*(?:>|(?:[-+*]|\d+[.)])\s)/.test(text.slice(start, end));
	return hasListOrQuote || literals.some((literal) => literal.start < end && end < literal.end);
}

/**
 * Find the comments from the first to the last. What looks like code in a comment is none,
 * and can go on after the comment. So the text is read again without such a comment.
 */
function readComments(markdown: string): { comments: Comment[]; rest: string } {
	const comments: Comment[] = [];
	let rest = markdown;
	const opener = /%%|<!--/g;
	if (!opener.test(markdown)) return { comments, rest };
	opener.lastIndex = 0;
	let literals = literalRanges(rest);
	// In code and maths, "%%" means something else.
	let visible = overwrite(rest, literals, " ");
	for (let found = opener.exec(visible); found; found = opener.exec(visible)) {
		const comment = commentAt(found.index, rest, visible);
		if (!comment) continue;
		comments.push(comment);
		const isReadAgain = changesWhatFollows(comment, rest, literals);
		rest = overwrite(rest, [comment], INVISIBLE);
		if (isReadAgain) literals = literalRanges(rest);
		visible = isReadAgain ? overwrite(rest, literals, " ") : overwrite(visible, [comment], INVISIBLE);
		opener.lastIndex = comment.end;
	}
	return { comments, rest };
}

/** The text with an invisible character for each one in a comment. */
export function overwriteComments(markdown: string): string {
	return readComments(markdown).rest;
}

/** @param reportOpen is called with each comment that has no end, and so hides all that follows. */
export function withoutComments(markdown: string, reportOpen: (comment: string) => void): string {
	let out = "";
	let next = 0;
	const { comments } = readComments(markdown);
	comments.forEach(({ start, end, isClosed }, at) => {
		if (!isClosed) reportOpen(markdown.slice(start, end));
		out += markdown.slice(next, start);
		next = end;
		const space = /[ \t]*/y;
		space.lastIndex = end;
		const after = space.exec(markdown)![0];
		// Comments in a row count as one.
		if (comments[at + 1]?.start === end + after.length) return void (next += after.length);
		next += after.length;
		const line = out.slice(out.lastIndexOf("\n") + 1).replace(QUOTE_PREFIX, "");
		const following = markdown.slice(next, next + 8);
		if (containerPrefix(line) !== line) {
			// `**Decision %%pending%%**` is only bold without the space.
			if (after === "" && CLOSING_MARKS.test(following)) out = out.replace(/[ \t]+$/, "");
			out += after;
			return;
		}
		// The space after a comment at the start of a line would indent the line, and a
		// list item that starts with an empty line ends there.
		const isEmptyItem = line.trim() !== "" && following.startsWith("\n");
		if (isEmptyItem) out += INVISIBLE;
	});
	return out + markdown.slice(next);
}

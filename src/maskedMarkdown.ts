/**
 * Finds the code in a note and takes it out, so that Obsidian syntax can be rewritten
 * without touching any syntax inside code.
 */
import { codeSpans, MASKED_BLOCK, MASKED_SPAN, textBlocks } from "./markdownBlocks";
import { blockMathsIn } from "./maths";
import { encodeMark } from "./sentinels";
import { changeRanges, type TextRange } from "./text";

// Private-use characters around the number of a piece of code.
const PLACEHOLDER = new RegExp(`[${MASKED_SPAN}${MASKED_BLOCK}](\\d+)\uE001`, "g");

export class MaskedMarkdown {
	/** The note, with a placeholder for each code span and code block. */
	readonly text: string;
	private readonly code: { source: string; mark: string }[] = [];

	constructor(markdown: string) {
		this.text = changeRanges(markdown, codeRanges(markdown), (source, { kind }) => {
			const start = maskOf(kind);
			const mark = start === MASKED_BLOCK ? withoutAdf(source) : encodeMark({ code: contentOf(source, kind) });
			this.code.push({ source, mark });
			return `${start}${this.code.length - 1}\uE001`;
		});
	}

	/** Put the code back as it was written. */
	reveal(text: string): string {
		return text.replace(PLACEHOLDER, (placeholder, index: string) => this.code[Number(index)]?.source ?? placeholder);
	}

	/**
	 * Put the code back for the library, with a mark for each code span. It would end
	 * bold text at a code span, and replace what looks like a task box or an image in it.
	 */
	revealWithMarks(text: string): string {
		return text.replace(PLACEHOLDER, (placeholder, index: string) => this.code[Number(index)]?.mark ?? placeholder);
	}
}

/** The library puts the content of an `adf` block, which is Confluence Cloud's page format, into the page. Show it as code. */
function withoutAdf(codeBlock: string): string {
	return codeBlock.replace(/^([`~]{3,}[ \t]*)adf(?=[ \t]*(?:\n|$))/, "$1json");
}

/** Change a note everywhere but in its code. */
export function outsideCode(markdown: string, change: (text: string) => string): string {
	const note = new MaskedMarkdown(markdown);
	return note.reveal(change(note.text));
}

interface CodeRange extends TextRange {
	kind: "fenced" | "indented" | "span" | "span in a row";
}

/** What starts the placeholder of a piece of code. */
function maskOf(kind: CodeRange["kind"]): string {
	return kind === "fenced" || kind === "indented" ? MASKED_BLOCK : MASKED_SPAN;
}

/** Where the code blocks and code spans are, in order. */
function codeRanges(markdown: string): CodeRange[] {
	if (!/[`~]| {4}|\t/.test(markdown)) return [];
	return textBlocks(markdown).flatMap(({ kind, start, end }): CodeRange[] => {
		if (kind === "maths") return [];
		if (kind === "fenced" || kind === "indented") return [{ kind, start, end }];
		return codeSpans(markdown.slice(start, end)).map((span) => ({
			kind: kind === "row" ? "span in a row" : "span",
			start: start + span.start,
			end: start + span.end,
		}));
	});
}

/** Where the code is, and the maths between two "$$", in order. */
export function literalRanges(markdown: string): TextRange[] {
	const code = codeRanges(markdown);
	const withoutCode = changeRanges(markdown, code, (part, { kind }) => maskOf(kind).repeat(part.length));
	return [...code, ...blockMathsIn(withoutCode)].sort((a, b) => a.start - b.start);
}

/** What is in a code span. */
function contentOf(span: string, kind: CodeRange["kind"]): string {
	const content = span
		.replace(/^(`+)([\s\S]*)\1$/, "$2")
		.replace(/\n[ \t]*/g, " ")
		.replace(/^ (.*[^ ].*) $/, "$1");
	// As in the library, a "|" in code does not end the cell.
	return kind === "span in a row" ? content.replace(/\\\|/g, "|") : content;
}

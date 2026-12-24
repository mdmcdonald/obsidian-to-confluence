/**
 * Finds the code in a note and takes it out, so that Obsidian syntax can be rewritten
 * without touching any syntax inside code.
 */
import { blockLines, containerPrefix, type LineRange } from "./markdownBlocks";
import { blockMathsRanges, type TextRange } from "./maths";
import { encodeMark } from "./sentinels";

// Private-use characters around the number of a piece of code.
const PLACEHOLDER = /\uE000(\d+)\uE001/g;

export class MaskedMarkdown {
	/** The note, with a placeholder for each code span and code block. */
	readonly text: string;
	private readonly code: { source: string; mark: string }[] = [];

	constructor(markdown: string) {
		let text = "";
		let done = 0;
		for (const { start, end, content } of codeRanges(markdown)) {
			const source = markdown.slice(start, end);
			text += `${markdown.slice(done, start)}\uE000${this.code.length}\uE001`;
			this.code.push({ source, mark: content === undefined ? withoutAdf(source) : encodeMark({ code: content }) });
			done = end;
		}
		this.text = text + markdown.slice(done);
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
	/** What is in a code span. Undefined for a code block. */
	content?: string;
}

/** Where the code blocks and code spans are, in order. */
function codeRanges(markdown: string): CodeRange[] {
	if (!/[`~]| {4}|\t/.test(markdown)) return [];
	const lines = markdown.split("\n");
	const starts: number[] = [];
	let offset = 0;
	for (const line of lines) {
		starts.push(offset);
		offset += line.length + 1;
	}
	const { fenced, indented, paragraphs, tableRows } = blockLines(markdown);
	const blocks = fenced.map(({ start, end }) => ({
		start: starts[start] + lines[start].search(/`{3}|~{3}/),
		end: starts[end - 1] + lines[end - 1].length,
	}));
	const spansIn = ({ start: first, end: last }: LineRange) =>
		codeSpans(lines.slice(first, last).join("\n")).map(({ start, end, content }) => ({
			start: starts[first] + start,
			end: starts[first] + end,
			content,
		}));
	const spans = [
		...paragraphs.flatMap(spansIn),
		// As in the library, a "|" in code does not end the cell.
		...tableRows.flatMap(spansIn).map((span) => ({ ...span, content: span.content.replace(/\\\|/g, "|") })),
	];
	const indentedBlocks = indented.map(({ start, end }) => ({
		start: starts[start] + containerPrefix(lines[start]).length,
		end: starts[end - 1] + lines[end - 1].length,
	}));
	return [...blocks, ...spans, ...outsideMaths(indentedBlocks, markdown, [...blocks, ...spans])].sort(
		(a, b) => a.start - b.start,
	);
}

/** Leave out the lines that are only indented because they belong to a formula. */
function outsideMaths(indented: TextRange[], markdown: string, code: readonly TextRange[]): TextRange[] {
	if (indented.length === 0) return indented;
	const maths = mathsBetween(code, markdown);
	return indented.filter((block) => !maths.some(({ start, end }) => start < block.start && block.start < end));
}

/** Where the maths on lines of its own is. It cannot contain code. */
function mathsBetween(code: readonly TextRange[], markdown: string): TextRange[] {
	if (!markdown.includes("$$")) return [];
	let text = markdown;
	for (const { start, end } of code) {
		text = text.slice(0, start) + "\uE000".repeat(end - start) + text.slice(end);
	}
	return blockMathsRanges(text);
}

/** Where the code is, and the maths on lines of its own, in order. */
export function literalRanges(markdown: string): TextRange[] {
	const code = codeRanges(markdown);
	return [...code, ...mathsBetween(code, markdown)].sort((a, b) => a.start - b.start);
}

/** Code spans in one paragraph, by CommonMark's rules: a backslash only escapes the opening backtick. */
function codeSpans(text: string): (TextRange & { content: string })[] {
	const spans: (TextRange & { content: string })[] = [];
	const run = /\\[\s\S]|`+/g;
	for (let opener = run.exec(text); opener; opener = run.exec(text)) {
		if (opener[0][0] === "\\") continue;
		const ticks = opener[0];
		const closer = new RegExp(`(?<!\`)${ticks}(?!\`)`, "g");
		closer.lastIndex = run.lastIndex;
		if (!closer.exec(text)) continue;
		const content = text
			.slice(run.lastIndex, closer.lastIndex - ticks.length)
			.replace(/\n[ \t]*/g, " ")
			.replace(/^ (.*[^ ].*) $/, "$1");
		spans.push({ start: opener.index, end: closer.lastIndex, content });
		run.lastIndex = closer.lastIndex;
	}
	return spans;
}

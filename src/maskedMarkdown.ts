/**
 * Finds the code in a note and takes it out, so that Obsidian syntax can be rewritten
 * without touching any syntax inside code.
 */
import { blockLines, columnsOf, containerPrefix, indentUpTo, type LineRange } from "./markdownBlocks";
import { findBlockMaths, type BlockMaths, type TextRange } from "./maths";
import { encodeMark } from "./sentinels";

// Private-use characters around the number of a piece of code.
const PLACEHOLDER = /\uE000(\d+)\uE001/g;

export class MaskedMarkdown {
	/** The note, with a placeholder for each code span and code block. */
	readonly text: string;
	private readonly code: { source: string; mark: string }[] = [];

	constructor(markdown: string) {
		this.text = changeRanges(markdown, codeRanges(markdown), (source, { kind }) => {
			const isBlock = kind === "fenced" || kind === "indented";
			this.code.push({ source, mark: isBlock ? withoutAdf(source) : encodeMark({ code: contentOf(source, kind) }) });
			return `\uE000${this.code.length - 1}\uE001`;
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

/** Change the text in some ranges, which are in order and do not overlap. */
function changeRanges<Range extends TextRange>(
	text: string,
	ranges: readonly Range[],
	change: (part: string, range: Range) => string,
): string {
	let out = "";
	let done = 0;
	for (const range of ranges) {
		out += text.slice(done, range.start) + change(text.slice(range.start, range.end), range);
		done = range.end;
	}
	return out + text.slice(done);
}

interface CodeRange extends TextRange {
	kind: "fenced" | "indented" | "span" | "span in a row";
}

/** Where the code blocks and code spans are, in order. */
function codeRanges(markdown: string): CodeRange[] {
	if (!/[`~]| {4}|\t/.test(markdown)) return [];
	const asWritten = codeIn(markdown);
	// A line of a formula can look like code, or like a list item to which the code after it would belong.
	const maths = mathsBetween(
		asWritten.filter(({ kind }) => kind !== "indented"),
		markdown,
	);
	return maths.length === 0 ? asWritten : codeIn(withoutMaths(markdown, maths));
}

function codeIn(markdown: string): CodeRange[] {
	const { fenced, indented, paragraphs, tableRows } = blockLines(markdown);
	const lines = markdown.split("\n");
	const starts: number[] = [];
	let offset = 0;
	for (const line of lines) {
		starts.push(offset);
		offset += line.length + 1;
	}
	const blocksOf = (kind: CodeRange["kind"], ranges: LineRange[], indentOf: (line: string) => number) =>
		ranges.map(({ start, end }) => ({
			kind,
			start: starts[start] + indentOf(lines[start]),
			end: starts[end - 1] + lines[end - 1].length,
		}));
	const spansOf = (kind: CodeRange["kind"], ranges: LineRange[]) =>
		ranges.flatMap(({ start: first, end: last }) =>
			codeSpans(lines.slice(first, last).join("\n")).map(({ start, end }) => ({
				kind,
				start: starts[first] + start,
				end: starts[first] + end,
			})),
		);
	return [
		...blocksOf("fenced", fenced, (line) => line.search(/`{3}|~{3}/)),
		...blocksOf("indented", indented, (line) => containerPrefix(line).length),
		...spansOf("span", paragraphs),
		...spansOf("span in a row", tableRows),
	].sort((a, b) => a.start - b.start);
}

/** Where the maths on lines of its own is. It cannot contain code. */
function mathsBetween(code: readonly TextRange[], markdown: string): BlockMaths[] {
	return markdown.includes("$$") ? findBlockMaths(changeRanges(markdown, code, hidden)) : [];
}

/** The same text, with placeholders for the maths. Its lines keep the indentation of the list around it. */
function withoutMaths(markdown: string, maths: readonly BlockMaths[]): string {
	return changeRanges(markdown, maths, (formula, { prefix }) =>
		formula.replace(/^.+/gm, (line) => {
			const indent = indentUpTo(/^[ \t]*/.exec(line)![0], columnsOf(prefix));
			return indent + hidden(line.slice(indent.length));
		}),
	);
}

function hidden(text: string): string {
	return "\uE000".repeat(text.length);
}

/** Where the code is, and the maths on lines of its own, in order. */
export function literalRanges(markdown: string): TextRange[] {
	const code = codeRanges(markdown);
	return [...code, ...mathsBetween(code, markdown)].sort((a, b) => a.start - b.start);
}

/** Code spans in one paragraph, by CommonMark's rules: a backslash only escapes the opening backtick. */
function codeSpans(text: string): TextRange[] {
	const spans: TextRange[] = [];
	const run = /\\[\s\S]|`+/g;
	for (let opener = run.exec(text); opener; opener = run.exec(text)) {
		if (opener[0][0] === "\\") continue;
		const closer = new RegExp(`(?<!\`)${opener[0]}(?!\`)`, "g");
		closer.lastIndex = run.lastIndex;
		if (!closer.exec(text)) continue;
		spans.push({ start: opener.index, end: closer.lastIndex });
		run.lastIndex = closer.lastIndex;
	}
	return spans;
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

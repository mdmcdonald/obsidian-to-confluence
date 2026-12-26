/** Small text helpers shared by several modules. */

/**
 * Remove the quotes around a value that arrived pre-quoted from YAML. Only a
 * matching pair counts, and only when the same quote does not occur inside, so
 * `What is "lift"` and `"Radar" and "sonar"` are left alone.
 */
export function stripQuotes(value: string): string {
	return value.trim().replace(/^(["'])((?:(?!\1)[\s\S])*)\1$/, "$2");
}

/** A short, stable hash (FNV-1a) as 6 hex characters. */
export function shortHash(value: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < value.length; i++) {
		h ^= value.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(16).padStart(8, "0").slice(0, 6);
}

/**
 * A frontmatter value as a list of non-empty strings: one value counts as a list
 * of one. Leaves out empty list items, which are null, and nested structures.
 */
export function stringList(value: unknown): string[] {
	return (Array.isArray(value) ? value : [value])
		.filter((item) => item !== undefined && typeof item !== "object")
		.map((item) => stripQuotes(String(item)).trim())
		.filter(Boolean);
}

/** A text in which every line ends in a line feed. */
export function withUnixLines(raw: string): string {
	return raw.replace(/\r\n?/g, "\n");
}

/**
 * The block of properties at the start of a note, which can be empty, and the YAML in it. For Obsidian,
 * dashes with a space after them are a rule. What is below them only counts here when it is more than
 * comments, because it can be the author's `connie-publish: false`.
 */
function blockAtTop(text: string): { block: string; yaml: string } {
	const [block = "", space = "", yaml = ""] = /^---([\t ]*)\n([^]*?\n)??---[\t ]*(?:\n|$)/.exec(text) ?? [];
	const isRule = space !== "" && !/^[\t ]*[^\s#]/m.test(yaml);
	return isRule ? { block: "", yaml: "" } : { block, yaml };
}

/**
 * A note's text without its frontmatter, with Unix line endings and no blank
 * lines at the start. Every rule that reads a note's text works on this, so none
 * of them can mistake frontmatter for content.
 */
export function noteBody(raw: string): string {
	const text = withUnixLines(raw);
	return text.slice(blockAtTop(text).block.length).replace(/^(?:[\t ]*\n)+/, "");
}

/** The YAML in the block that noteBody leaves out. */
export function frontmatterBlock(raw: string): string {
	return blockAtTop(withUnixLines(raw)).yaml;
}

/**
 * A note with no spaces after the dashes around its properties. With them, Obsidian does not find the block.
 *
 * @throws when a line in it starts with "#". That can be a heading so far, and Obsidian would remove it as a comment.
 */
export function withPlainDashes(raw: string): string {
	const { block, yaml } = blockAtTop(withUnixLines(raw));
	if (!block) return raw;
	if (/^---[\t ]/.test(block) && /^[\t ]*#/m.test(yaml)) {
		throw new Error(
			"The dashes at its top have a space after them. Take the space away if there are properties below them, and put an empty line above them if not",
		);
	}
	return raw.replace(/^---[\t ]*(\r?\n(?:[^]*?\n)??)---[\t ]*(?=\r?\n|$)/, "---$1---");
}

/** What went wrong, for the person who has to act on it. */
export function errorText(error: unknown): string {
	if (error instanceof Error) return error.message;
	return typeof error === "string" ? error : (JSON.stringify(error) ?? String(error));
}

/** The start of a text, on one line, for a message about it. */
export function excerpt(text: string, maxLength = 80): string {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > maxLength ? `${line.slice(0, maxLength)}…` : line;
}

/** A term without the namespace of a graph id, such as `kb:Radar`. "Radar: an overview" has none. */
export function withoutNamespace(term: string): string {
	return term.replace(/^[a-z][a-z0-9]*:(?=\S)/i, "");
}

/** Decode a percent-encoded address, or return it as it is when it is not valid. */
export function decodeAddress(address: string): string {
	try {
		return decodeURIComponent(address);
	} catch {
		return address;
	}
}

/** Characters `start` up to, but not including, `end`. */
export interface TextRange {
	start: number;
	end: number;
}

/** Change the text in some ranges, which are in order and do not overlap. */
export function changeRanges<Range extends TextRange>(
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

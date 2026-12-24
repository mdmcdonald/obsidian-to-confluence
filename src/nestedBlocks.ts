/**
 * Takes blocks out that the library's parser cannot deal with where they are.
 *
 * It drops a whole list item with a table, a heading or a rule in it, because
 * Confluence Cloud does not allow that. And after a table, wherever that is, it takes
 * every line for a paragraph. So each of these blocks becomes a code block, which the
 * library lets through, and parsedPage.ts parses it on its own and puts it back.
 */
import { containerPrefix, indentLike, nestedBlocks } from "./markdownBlocks";
import { encodeBlock, INVISIBLE, NESTED_BLOCK_LANGUAGE } from "./sentinels";

/** What starts a quote, a heading, a list, a rule or code at the start of a line, and so in the library also in a cell. */
const CELL_START =
	/((?<!\\)\|[\t ]*)(?=>|#{1,6}(?:[\s|]|$)|(?:[-+*]|\d{1,9}[.)])(?:[\s|]|$)|([-*_])(?:[\t ]*\2){2,}[\t ]*(?:\||$)|`{3}|~{3})/g;

/** Keep the text of the cells in a table row, such as `>= 0.95` or `2. Test`, as it is. */
function protectCells(row: string): string {
	return row.replace(CELL_START, `$1${INVISIBLE}`);
}

/**
 * Do so in every line that can be a row. The library also takes a header with fewer cells
 * than the line under it for a table, which wrapNestedBlocks does not.
 */
export function protectTableCells(markdown: string): string {
	return markdown.replace(/^.*\|.*\|.*$/gm, (line) => (/^[\s|:-]+$/.test(line) ? line : protectCells(line)));
}

/** The library takes the first letter of a row for its "|". */
function completeTable([header, line, ...rows]: string[]): string[] {
	const complete = (row: string) => protectCells(row.startsWith("|") ? row : `| ${row}`);
	return [complete(header), line, ...rows.map(complete)];
}

export function wrapNestedBlocks(markdown: string): string {
	const lines = markdown.split("\n");
	const out: string[] = [];
	let next = 0;
	for (const { start, end, isTable } of nestedBlocks(markdown)) {
		const [first, ...rest] = lines.slice(start, end);
		// The block can start on the line of its list marker.
		const prefix = containerPrefix(first);
		const block = [first.slice(prefix.length), ...rest].map((line) => line.trim());
		const wrapped = encodeBlock(NESTED_BLOCK_LANGUAGE, (isTable ? completeTable(block) : block).join("\n"))
			.split("\n")
			.join(`\n${indentLike(prefix)}`);
		out.push(...lines.slice(next, start), prefix + wrapped);
		next = end;
	}
	return next === 0 ? markdown : [...out, ...lines.slice(next)].join("\n");
}

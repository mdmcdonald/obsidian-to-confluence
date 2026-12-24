/**
 * Takes blocks out that the library's parser cannot deal with where they are.
 *
 * It drops a whole list item with a table, a heading or a rule in it, because
 * Confluence Cloud does not allow that. And after a table, wherever that is, it takes
 * every line for a paragraph. So each of these blocks becomes a code block, which the
 * library lets through, and parsedPage.ts parses it on its own and puts it back.
 */
import { containerPrefix, indentLike, nestedBlocks } from "./markdownBlocks";
import { encodeBlock, NESTED_BLOCK_LANGUAGE } from "./sentinels";

export function wrapNestedBlocks(markdown: string): string {
	const lines = markdown.split("\n");
	const out: string[] = [];
	let next = 0;
	for (const { start, end } of nestedBlocks(markdown)) {
		const [first, ...rest] = lines.slice(start, end);
		// The block can start on the line of its list marker.
		const prefix = containerPrefix(first);
		const block = [first.slice(prefix.length), ...rest].map((line) => line.trim()).join("\n");
		const wrapped = encodeBlock(NESTED_BLOCK_LANGUAGE, block)
			.split("\n")
			.join(`\n${indentLike(prefix)}`);
		out.push(...lines.slice(next, start), prefix + wrapped);
		next = end;
	}
	return next === 0 ? markdown : [...out, ...lines.slice(next)].join("\n");
}

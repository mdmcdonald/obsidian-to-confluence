/** `%%...%%` and `<!-- ... -->`, which Obsidian does not show to a reader. */
import { containerPrefix } from "./markdownBlocks";
import { outsideCode } from "./maskedMarkdown";
import { INVISIBLE } from "./sentinels";

const COMMENTS = /(?:(?:%%[\s\S]*?%%|<!--[\s\S]*?-->)([ \t]*))+/g;

export function withoutComments(markdown: string): string {
	return /%%|<!--/.test(markdown) ? outsideCode(markdown, removeComments) : markdown;
}

function removeComments(text: string): string {
	return text.replace(COMMENTS, (comments: string, space: string, at: number) => {
		const line = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
		const before = line.replace(/^(?:[ \t]*>)+ ?/, "");
		if (containerPrefix(before) !== before) return space;
		// The space after a comment at the start of a line would indent the line, and a
		// list item that starts with an empty line ends there.
		const isEmptyItem = before.trim() !== "" && text[at + comments.length] === "\n";
		return isEmptyItem ? INVISIBLE : "";
	});
}

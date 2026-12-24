/**
 * What happens to a page between the library's parser and its publisher: what the
 * parser could not take is put back, and what it lost is found.
 */
import { parseMarkdownToADF } from "@markdown-confluence/lib/dist/MdToADF.js";
import { missingText } from "./missingText";
import { decodeBlock, decodeMark, NESTED_BLOCK_LANGUAGE, splitAtMarks, type PageImage } from "./sentinels";
import { errorText } from "./text";

/** A note that cannot be read, or that the library cannot make a page of. */
export class NoteNotConverted extends Error {
	/** Why. The message also names the note. */
	readonly reason: string;

	constructor(
		readonly path: string,
		cause: unknown,
	) {
		const reason = errorText(cause);
		super(`${path} could not be converted. ${reason}`);
		this.reason = reason;
	}
}

export interface AdfNode {
	type?: string;
	text?: string;
	attrs?: object;
	content?: (AdfNode | undefined)[];
}

/**
 * Complete a page in place.
 *
 * @param markdown what the page was parsed from.
 * @returns the pieces of text that are missing from the page.
 */
export function completePage(page: AdfNode, markdown: string, confluenceBaseUrl: string): string[] {
	const missing = missingText(markdown, page);
	const complete = (node: AdfNode): void => {
		node.content = node.content?.flatMap((child): AdfNode[] => {
			if (!child) return [];
			if (child.text !== undefined) return withImages(child, child.text);
			const nested = nestedMarkdown(child);
			if (nested === undefined) {
				complete(child);
				return [child];
			}
			const blocks: AdfNode = parseMarkdownToADF(nested, confluenceBaseUrl);
			missing.push(...completePage(blocks, nested, confluenceBaseUrl));
			return (blocks.content ?? []).filter((block) => block !== undefined);
		});
	};
	complete(page);
	return missing;
}

/** The text of every code block on a page. */
export function codeBlocks({ type, content = [] }: AdfNode): string[] {
	if (type === "codeBlock") return [content[0]?.text ?? ""];
	return content.flatMap((child) => (child ? codeBlocks(child) : []));
}

function nestedMarkdown({ type, attrs, content }: AdfNode): string | undefined {
	const { language }: { language?: string } = attrs ?? {};
	if (type !== "codeBlock" || language !== NESTED_BLOCK_LANGUAGE) return undefined;
	return decodeBlock(NESTED_BLOCK_LANGUAGE, content?.[0]?.text ?? "");
}

function withImages(node: AdfNode, text: string): AdfNode[] {
	const nodes: AdfNode[] = [];
	for (const part of splitAtMarks(text)) {
		const image = decodeMark(part)?.image;
		const last = nodes.at(-1);
		if (image) nodes.push(mediaNode(image));
		// Where two texts follow each other, the library loses the image or line
		// break after them.
		else if (last?.text !== undefined) last.text += part;
		else nodes.push({ ...node, text: part });
	}
	return nodes;
}

/** The kind of node that the library uploads the file of. */
function mediaNode({ path, url, width }: PageImage): AdfNode {
	return {
		type: "media",
		attrs: {
			...(path === undefined ? { type: "external", url } : { type: "file", url: `file://${path}` }),
			// The library writes the size of the file itself into "width".
			...(width === undefined ? {} : { __displayWidth: width }),
		},
	};
}

/**
 * What happens to a page between the library's parser and its publisher: what the
 * parser could not take is put back, and what it lost is found.
 */
import { parseMarkdownToADF } from "@markdown-confluence/lib/dist/MdToADF.js";
import { missingText } from "./missingText";
import { decodeBlock, decodeMark, NESTED_BLOCK_LANGUAGE, splitAtMarks, type PageImage } from "./sentinels";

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
	return splitAtMarks(text).map((part) => {
		const image = decodeMark(part)?.image;
		return image ? mediaNode(image) : { ...node, text: part };
	});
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

/**
 * What happens to a page between the library's parser and its publisher: what the
 * parser could not take is put back, and what it lost is found.
 */
import { parseMarkdownToADF } from "@markdown-confluence/lib/dist/MdToADF.js";
import { missingText } from "./missingText";
import { decodeBlock, decodeMark, NESTED_BLOCK_LANGUAGE, readable, splitAtMarks, type PageImage } from "./sentinels";

export interface AdfNode {
	type?: string;
	text?: string;
	/** Those that the plugin reads or writes. */
	attrs?: {
		language?: string;
		layout?: string;
		level?: number;
		/** Of a media node: "file" or "external". */
		type?: string;
		url?: string;
		id?: string;
		collection?: string;
		width?: number;
		__displayWidth?: number;
		extensionKey?: string;
		parameters?: { macroParams?: Record<string, { value?: unknown }> };
	};
	/** One that the library has deleted is null in the JSON that it sends. */
	marks?: (AdfMark | null)[];
	content?: (AdfNode | undefined)[];
}

export interface AdfMark {
	type?: string;
	attrs?: { href?: string };
}

/**
 * Complete a page in place.
 *
 * @param markdown what the page was parsed from.
 * @param report is called for each piece of text that is missing from the page, and
 *   for the text of each link that leads nowhere.
 */
export function completePage(
	page: AdfNode,
	markdown: string,
	confluenceBaseUrl: string,
	report: (kind: "content-dropped" | "address-not-supported", text: string) => void,
): void {
	for (const text of missingText(markdown, page)) report("content-dropped", text);
	const complete = (node: AdfNode): void => {
		const content = node.content?.flatMap((child): AdfNode[] => {
			if (!child) return [];
			if (child.text !== undefined) {
				if (child.marks?.some(isDeadLink)) {
					report("address-not-supported", readable(child.text));
					child.marks = child.marks.filter((mark) => !isDeadLink(mark));
				}
				return withImages(child, child.text);
			}
			const nested = nestedMarkdown(child);
			if (nested === undefined) {
				if (child.type !== "codeBlock") complete(child);
				return [child];
			}
			const blocks: AdfNode = parseMarkdownToADF(nested, confluenceBaseUrl);
			completePage(blocks, nested, confluenceBaseUrl, report);
			return (blocks.content ?? []).filter((block) => block !== undefined);
		});
		node.content = content && joinTexts(content);
	};
	complete(page);
}

/** The library writes "#" for an address that Confluence Cloud does not allow, such as `obsidian://`. */
function isDeadLink(mark: AdfMark | null): boolean {
	return mark?.type === "link" && mark.attrs?.href === "#";
}

/** The text of every code block on a page. */
export function codeBlocks({ type, content = [] }: AdfNode): string[] {
	if (type === "codeBlock") return [content[0]?.text ?? ""];
	return content.flatMap((child) => (child ? codeBlocks(child) : []));
}

function nestedMarkdown({ type, attrs, content }: AdfNode): string | undefined {
	if (type !== "codeBlock" || attrs?.language !== NESTED_BLOCK_LANGUAGE) return undefined;
	return decodeBlock(NESTED_BLOCK_LANGUAGE, content?.[0]?.text ?? "");
}

function withImages(node: AdfNode, text: string): AdfNode[] {
	return splitAtMarks(text).map((part) => {
		const image = decodeMark(part)?.image;
		return image ? mediaNode(image) : { ...node, text: part };
	});
}

/**
 * Join texts with the same formatting that follow each other. The library would do so
 * later, but lose the image, line break or address after them.
 */
function joinTexts(nodes: AdfNode[]): AdfNode[] {
	const formatting = ({ marks = [] }: AdfNode) => JSON.stringify(marks);
	const joined: AdfNode[] = [];
	for (const node of nodes) {
		const last = joined.at(-1);
		if (last?.text === undefined || node.text === undefined || formatting(last) !== formatting(node)) {
			joined.push(node);
		} else last.text += node.text;
	}
	return joined;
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

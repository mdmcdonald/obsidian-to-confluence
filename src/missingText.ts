/**
 * Finds text that the library lost on the way from Markdown to the page. It drops a
 * list item, and all that is in it, when the item holds something Confluence Cloud
 * does not allow there, such as a table or a heading, and does not say so.
 */
import { visibleText, withoutAddresses } from "./markdownBlocks";
import { decodeBlock, NESTED_BLOCK_LANGUAGE, readable } from "./sentinels";
import { decodeAddress } from "./text";

interface AdfNode {
	type?: string;
	text?: string;
	attrs?: { url?: string };
	marks?: { attrs?: { href?: unknown } }[];
	content?: (AdfNode | undefined)[];
}

/** The text of each paragraph, heading, table cell and code block of the page, without addresses. */
function textBlocks(node: AdfNode | undefined): string[] {
	const children = node?.content ?? [];
	const isTextBlock = children.some((child) => child?.text !== undefined);
	return isTextBlock ? [children.map(textOf).join("")] : children.flatMap(textBlocks);
}

function textOf(node: AdfNode | undefined): string {
	if (node?.text === undefined) return node?.type === "inlineCard" ? withoutAddresses(node.attrs?.url ?? "") : "";
	const { text, marks = [] } = node;
	const rest = withoutAddresses(text);
	// The library shows "%20" in an address as the space that it stands for.
	const isWholeAddress = rest !== text && marks.some(({ attrs }) => decodeAddress(String(attrs?.href)).endsWith(text));
	return isWholeAddress ? "" : rest;
}

/** Letters and digits only: spacing, punctuation and task boxes change on the way. */
function essence(text: string): string {
	return text.replace(/\[[ xX*]\]/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
}

/** How many blocks, from `from` on, make up a text. A table row is several, and so is a paragraph with an image. */
function blocksWith(text: string, blocks: readonly string[], from: number): number {
	let length = 0;
	let end = from;
	while (length < text.length && end < blocks.length && text.startsWith(blocks[end], length)) {
		length += blocks[end++].length;
	}
	return length === text.length ? end - from : 0;
}

/** A missing piece as the author would know it. */
function described(piece: string): string {
	const nested: unknown = decodeBlock(NESTED_BLOCK_LANGUAGE, piece);
	return readable(typeof nested === "string" ? visibleText(nested).join(" ") : piece);
}

/**
 * The pieces of text that are in the Markdown but not on the page.
 *
 * @param page the library's document for the same Markdown.
 */
export function missingText(markdown: string, page: AdfNode): string[] {
	const blocks = textBlocks(page)
		.map(essence)
		.filter((text) => text !== "");
	const pieces = visibleText(markdown)
		.map((text) => ({ text, wanted: essence(withoutAddresses(text)) }))
		// `[[mention:...]]` is shown as a name.
		.filter(({ text, wanted }) => wanted !== "" && !text.includes("[[mention:"));

	const missing: string[] = [];
	let block = 0;
	for (let at = 0; at < pieces.length; at++) {
		let count = blocksWith(pieces[at].wanted, blocks, block);
		if (count === 0 && !pieces.slice(at + 1).some(({ wanted }) => blocksWith(wanted, blocks, block) > 0)) {
			// Nothing in the note explains what comes next on the page, so look further on.
			const later = blocks.findIndex((_, from) => from > block && blocksWith(pieces[at].wanted, blocks, from) > 0);
			if (later >= 0) {
				block = later;
				count = blocksWith(pieces[at].wanted, blocks, block);
			}
		}
		if (count === 0) missing.push(described(pieces[at].text));
		block += count;
	}
	return missing.filter((text) => text !== "");
}

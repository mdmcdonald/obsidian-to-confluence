/**
 * What the preprocessing passes tell the storage format converter about a page.
 *
 * The library's parser is in between, and knows neither page links, macros nor
 * maths, and ends bold text at a piece of code. So each of these travels as a mark in
 * the text, in hexadecimal digits between two private-use characters, which no Markdown
 * rule touches. Whole blocks travel as a code block with a language of its own.
 */

/** Where a link on the page goes. */
export type PageLink = (
	| /** Another page, or the heading `anchor` on it. */ { kind: "page"; title: string; anchor?: string }
	| /** A heading on this page. */ { kind: "anchor"; anchor: string }
	| /** A file attached to this page. */ { kind: "attachment"; filename: string }
) & {
	/** The link's text. Confluence shows it as it is, without formatting. */
	display: string;
};

/** An image from the vault, by its path, or from outside, by its URL. */
export type PageImage = ({ path: string; url?: undefined } | { url: string; path?: undefined }) & {
	/** In pixels, when the author gave one. */
	width?: number;
};

/** The start of a quote, or of the Confluence macro that a callout becomes, or its end. */
export type QuoteMark = { kind: "quote" } | { kind: "macro"; macro: string; title?: string } | { kind: "end" };

interface Marked {
	link: PageLink;
	image: PageImage;
	/** A code span. */
	code: string;
	/** TeX. */
	maths: string;
	/** TeX that is shown on lines of its own. */
	mathsBlock: string;
	quote: QuoteMark;
}

/** What a mark stands for: exactly one of these. */
export type Mark = {
	[Kind in keyof Marked]: Pick<Marked, Kind> & { [Other in Exclude<keyof Marked, Kind>]?: undefined };
}[keyof Marked];

/** A character that the converter takes out, for a place that must not be empty. */
export const INVISIBLE = "\u2060";

/** Another one, a control character, which ends an address in the text. */
export const ADDRESS_END = "\u001F";

function encode(value: unknown): string {
	return Buffer.from(JSON.stringify(value), "utf8").toString("hex");
}

function decode<T>(encoded: string): T | undefined {
	try {
		return JSON.parse(Buffer.from(encoded, "hex").toString("utf8")) as T;
	} catch {
		return undefined;
	}
}

/**
 * The private-use characters are in rare brackets, because Markdown looks at whether
 * there is punctuation next to the asterisks of `**See:**[[Page]]`.
 */
const MARK = /(\u2E28\uE010[0-9a-f]+\uE011\u2E29)/;

export function encodeMark(mark: Mark): string {
	return `\u2E28\uE010${encode(mark)}\uE011\u2E29`;
}

/** What a text stands for, when it is one mark and nothing else. */
export function decodeMark(text: string): Mark | undefined {
	return MARK.exec(text)?.[0] === text ? decode(text.slice(2, -2)) : undefined;
}

/** Split a text into its marks and what is between them. */
export function splitAtMarks(text: string): string[] {
	return text.split(MARK).filter((part) => part !== "");
}

// -- Code blocks --------------------------------------------------------------

/** Markdown that is parsed on its own (see nestedBlocks.ts). */
export const NESTED_BLOCK_LANGUAGE = "confluence-nested-block";
export const METADATA_LANGUAGE = "confluence-metadata";

/** A single value in the metadata panel: a link, a web address, or else plain text. */
export interface MetaValue {
	text: string;
	link?: Exclude<PageLink, { kind: "anchor" }>;
	url?: string;
}

export interface MetaField {
	label: string;
	values: MetaValue[];
}

interface Blocks {
	[NESTED_BLOCK_LANGUAGE]: string;
	[METADATA_LANGUAGE]: MetaField[];
}

export function encodeBlock<L extends keyof Blocks>(language: L, value: Blocks[L]): string {
	return `\`\`\`${language}\n${encode(value)}\n\`\`\``;
}

export function decodeBlock<L extends keyof Blocks>(language: L, code: string): Blocks[L] | undefined {
	return decode(code.trim());
}

// -- Messages to the author -----------------------------------------------------

/** Text in which every mark is replaced by what a reader would see. */
export function withoutMarks(text: string): string {
	return splitAtMarks(text)
		.map((part) => {
			const mark = decodeMark(part);
			if (!mark) return part;
			return (
				mark.link?.display ?? mark.code ?? mark.maths ?? mark.mathsBlock ?? mark.image?.path ?? mark.image?.url ?? ""
			);
		})
		.join("");
}

/** A piece of a note as a message shows it. */
export function readable(text: string): string {
	return withoutMarks(text).replaceAll(INVISIBLE, "").replaceAll(ADDRESS_END, "").trim();
}

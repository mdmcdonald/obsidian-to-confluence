/**
 * Rewrites the links and embeds of a note. Obsidian's `[[links]]` mean nothing to
 * the library, and it turns a relative link into a dead "#".
 *
 * Each pass works on text whose code is masked (see MaskedMarkdown). Where a link
 * leads is decided by linkResolver.ts.
 */
import type { DiagnosticKind } from "./diagnostics";
import { isLinkable, linkReferences, normaliseReference } from "./markdownBlocks";
import { escapeMarkdown, plainText } from "./plainText";
import { decodeMark, encodeMark, splitAtMarks } from "./sentinels";
import { decodeAddress } from "./text";

export interface LinkProblem {
	kind: DiagnosticKind;
	/** What the author needs to know beyond the target, such as the candidates. */
	detail?: string;
}

/** Where a link goes once the page is published. */
export type LinkDestination =
	/** A Confluence page. It can still have a problem, such as an ambiguous target. */
	| { kind: "page"; title: string; headings?: readonly string[]; problem?: LinkProblem }
	/** A file attached to the page the link is on. */
	| { kind: "attachment"; filename: string; problem?: undefined }
	/** Nowhere: only the link's text is published. */
	| { kind: "text"; problem: LinkProblem };

/** Decides where the links on one page go (see linkResolver.ts). */
export interface PageLinks {
	/** `[[target]]`, without its #heading and |alias. */
	wikilink(target: string): LinkDestination;
	/** `[text](target)` with a path as its target, decoded and without its #heading. */
	relativeLink(target: string): LinkDestination;
	/** Vault path of an embedded image, or undefined when there is no such file. */
	image(target: string): string | undefined;
	/** The headings of this page, as written, or undefined when they are not known. */
	readonly headings: readonly string[] | undefined;
}

/** Called for every link that does not lead where the author pointed it. */
export type ReportLink = (kind: DiagnosticKind, target: string, detail?: string) => void;

export interface LinkPass {
	links: PageLinks;
	report: ReportLink;
	/** What a reader sees of a link's text. */
	read(label: string): string;
}

// -- Parsing ----------------------------------------------------------------

/** What a link names, in either form. */
interface Target {
	/** "" for a link to a heading on the same page. */
	pageName: string;
	/** Heading text as written. */
	anchor?: string;
	/** `Page#^block`, which Confluence has no equivalent for. */
	isBlockRef: boolean;
}

export interface ParsedWikilink extends Target {
	alias?: string;
}

/** @param decode for an address, in which a "#" that belongs to a name is written "%23". */
function splitTarget(target: string, decode = (part: string) => part): Target {
	const hash = target.indexOf("#");
	const pageName = decode(hash < 0 ? target : target.slice(0, hash));
	// `Page#Chapter#Section` leads to the section, and `Page#C#` to "C#".
	const headings = hash < 0 ? [] : target.slice(hash + 1).split(/#(?=.)/);
	const fragment = decode(headings.at(-1) ?? "").trim();
	const isBlockRef = fragment.startsWith("^");
	return { pageName, anchor: isBlockRef ? undefined : fragment || undefined, isBlockRef };
}

/** Split the inside of a wikilink into its page, heading and alias. */
export function parseWikilink(inner: string): ParsedWikilink {
	// In a table the "|" before an alias has to be escaped.
	const [, target, aliasText] = /^([\s\S]*?)(?:\\?\|([\s\S]*))?$/.exec(inner)!;
	const { pageName, ...rest } = splitTarget(target);
	return { pageName: pageName.trim(), ...rest, alias: aliasText?.trim() || undefined };
}

/** Read the value of a property that is one wikilink and nothing else. */
export function wikilinkValue(value: string): ParsedWikilink | undefined {
	const inner = /^\[\[([^[\]]+)\]\]$/.exec(value)?.[1];
	return inner === undefined ? undefined : parseWikilink(inner);
}

// -- Headings ---------------------------------------------------------------

/** The form of a heading in an address on GitHub, which Markdown editors also write. */
function slugOf(heading: string): string {
	return heading
		.toLowerCase()
		.replace(/[^\p{L}\p{N}\s_-]/gu, "")
		.replace(/[\s-]+/g, "-")
		.replace(/^-|-$/g, "");
}

/**
 * The text of the heading that a link names, by its text or its slug.
 *
 * @param wanted what a reader sees of the name.
 */
function findHeading(wanted: string, headings: readonly string[] | undefined): string | undefined {
	if (!headings) return wanted; // nothing to check it against
	const texts = headings.map(plainText);
	// "C" and "C++" have the same slug.
	return texts.find((heading) => heading === wanted) ?? texts.find((heading) => slugOf(heading) === slugOf(wanted));
}

// -- Output -----------------------------------------------------------------

/** @param label the link's text, as Markdown. */
function renderLink(
	destination: LinkDestination,
	label: string,
	anchor: string | undefined,
	{ report, read }: LinkPass,
): string {
	const display = read(label);
	switch (destination.kind) {
		case "page": {
			const heading = anchor === undefined ? undefined : findHeading(read(anchor), destination.headings);
			if (anchor !== undefined && heading === undefined) report("heading-not-found", anchor, destination.title);
			return encodeMark({ link: { kind: "page", title: destination.title, anchor: heading, display } });
		}
		case "attachment":
			return encodeMark({ link: { kind: "attachment", filename: destination.filename, display } });
		case "text":
			return label;
	}
}

/** A link to a heading on the same page. */
function renderAnchor(anchor: string, label: string, { links, report, read }: LinkPass): string {
	const heading = findHeading(read(anchor), links.headings);
	if (heading !== undefined) {
		return encodeMark({ link: { kind: "anchor", anchor: heading, display: read(label) } });
	}
	report("heading-not-found", anchor, read(label));
	return label;
}

// -- Wikilinks --------------------------------------------------------------

function defaultLabel({ pageName, anchor, alias }: ParsedWikilink): string {
	return alias ?? [pageName, anchor].filter(Boolean).join(" > ");
}

/** In a note with short lines, a link can go on in the next line. */
const WIKILINK = /(?<![!\\])\[\[((?:(?!\[\[|\]\]|\n[ \t]*\n)[\s\S])*)\]\]/g;
/** `[[[1, 2]]]`, of which the library would show parts twice. */
const NOT_A_WIKILINK = /(?<!\\)\[{3,}/g;
/**
 * Brackets with nothing in them, or around a link that has been rewritten. The library
 * would take them for a link, and fail at a "%" in it.
 */
const LEFTOVER = /(?<!\\)\[\[(?!mention:)(?=(?:(?!\n[ \t]*\n)[\s\S])*?\]\])/g;

export function rewriteWikilinks(text: string, pass: LinkPass): string {
	const escaped = text.replace(NOT_A_WIKILINK, (brackets) => "\\[".repeat(brackets.length));
	return escaped
		.replace(WIKILINK, (whole, inner: string) => {
			const target = inner.trim().replace(/\s*\n\s*/g, " ");
			// The library turns `[[mention:...]]` into a mention.
			if (target === "" || target.startsWith("mention:")) return whole;
			return rewriteWikilink(target, pass);
		})
		.replace(LEFTOVER, "\\[\\[");
}

function rewriteWikilink(target: string, pass: LinkPass): string {
	const { links, report } = pass;
	const parsed = parseWikilink(target);
	const label = defaultLabel(parsed) || target;
	if (parsed.pageName === "") {
		if (parsed.anchor !== undefined) return renderAnchor(parsed.anchor, label, pass);
		report("block-ref-dropped", target, label);
		return label;
	}
	const destination = links.wikilink(parsed.pageName);
	if (destination.problem) report(destination.problem.kind, target, destination.problem.detail ?? label);
	if (parsed.isBlockRef && destination.kind === "page") report("block-ref-dropped", target, label);
	return renderLink(destination, label, parsed.anchor, pass);
}

// -- Embeds -----------------------------------------------------------------

/** The image formats that the library can upload. */
const IMAGE = /\.(?:bmp|cur|dds|gif|heif|icns|ico|j2c|jp2|jpe?g|ktx|png|pnm|psd|svg|tga|tiff|webp)$/i;

export function isImage(path: string): boolean {
	return IMAGE.test(path);
}

const EMBED = /!\[\[([^\n]*?)\]\]/g;

/** `![[image.png|text|300]]` and `![text|300x200](image.png)`: the number is a width, not a text. */
const SIZE = /(?:^|\|)\s*(\d+)(?:x\d+)?\s*$/;

/** @param label the alternative text and the size, as written. */
function renderImage(target: string, label: string, { links, report }: LinkPass): string {
	const size = SIZE.exec(label);
	const width = size ? Number(size[1]) : undefined;
	if (isExternal(target)) return encodeMark({ image: { url: target, width } });
	const path = links.image(target);
	if (path !== undefined) return encodeMark({ image: { path, width } });
	const alternative = (size ? label.slice(0, size.index) : label).trim();
	report("image-not-found", target, alternative || undefined);
	return alternative || escapeMarkdown(target);
}

export function rewriteEmbeds(text: string, pass: LinkPass): string {
	return text.replace(EMBED, (whole, inner: string) => {
		const target = inner.trim();
		if (target === "") return whole;
		const { pageName, alias } = parseWikilink(target);
		if (isImage(pageName)) return renderImage(pageName, alias ?? "", pass);
		const isLink = pageName === "" || !pass.links.wikilink(pageName).problem;
		if (isLink) pass.report("embed-not-supported", target);
		return rewriteWikilink(target, pass);
	});
}

// -- Markdown links and images ------------------------------------------------

const LABEL = String.raw`((?:\\.|[^\][\\\n]|\n(?![ \t]*\n)|\[[^\]\n]*\])*)`;
const ADDRESS = String.raw`(?:<([^<>\n]*)>|((?:[^\s()<]|\([^\s()]*\))+))`;
const TITLE = String.raw`(?:[ \t]+(?:"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\((?:\\.|[^()\\\n])*\)))?`;
const LINK_OR_IMAGE = new RegExp(String.raw`(?<!\\)(!?)\[${LABEL}\]\([ \t]*(?:${ADDRESS}${TITLE})?[ \t]*\)`, "g");

const CODE_OR_MARK = /\p{Co}/u;

/** An address outside the vault: it has a scheme or names a server. */
function isExternal(address: string): boolean {
	return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(address);
}

/** `[text][name]`, `[name][]` and `[name]`, for an address that is on a line `[name]: address`. */
const REFERENCE = String.raw`\[${LABEL}\](?:\[([^\]\n]*)\])?(?![(:[])`;
const LINK_REFERENCE = new RegExp(String.raw`(?<![\\!])${REFERENCE}`, "g");
const IMAGE_REFERENCE = new RegExp(String.raw`(?<=(?<!\\)!)${REFERENCE}`, "g");

/**
 * Write the address into each link and each image that has it elsewhere. The library would do
 * so for links, but not in a table, which it reads on its own (see nestedBlocks.ts).
 *
 * @param reveal puts the code back into a piece of the text.
 */
export function resolveReferences(text: string, reveal: (piece: string) => string): string {
	const keyOf = (name: string) => normaliseReference(reveal(name));
	const addresses = new Map([...linkReferences(text)].map(([name, address]) => [keyOf(name), address]));
	if (addresses.size === 0) return text;
	const resolve = (whole: string, label: string, name: string | undefined) => {
		const address = addresses.get(keyOf(name || label));
		return address === undefined ? whole : `[${label}](<${address}>)`;
	};
	// Images first, because one can be the text of a link.
	return text.replace(IMAGE_REFERENCE, resolve).replace(LINK_REFERENCE, resolve);
}

export function rewriteMarkdownLinks(text: string, pass: LinkPass): string {
	return text.replace(
		LINK_OR_IMAGE,
		(whole, bang: string, label: string, bracketed: string | undefined, plain: string | undefined) => {
			const address = (bracketed ?? plain ?? "").trim();
			if (bang) return rewriteImage(label, address, pass);
			if (address === "" || label.trim() === "") return whole;
			const marks = splitAtMarks(label).flatMap((part) => decodeMark(part) ?? []);
			// A link with an image in it. Only the image can be kept.
			if (label.includes("![") || marks.some(({ image }) => image)) return rewriteMarkdownLinks(label, pass);
			if (!isExternal(address)) return rewriteLink(label, address, pass);
			// Code in an address belongs to it.
			const href = CODE_OR_MARK.test(address) ? pass.read(address) : address;
			if (!isLinkable(href)) {
				pass.report("address-not-supported", address, pass.read(label));
				return label;
			}
			// Neither a page link nor a macro can be in a link.
			if (marks.length > 0) return `[${escapeMarkdown(pass.read(label))}](<${href}>)`;
			return href === address ? whole : `[${label}](<${href}>)`;
		},
	);
}

function rewriteLink(label: string, address: string, pass: LinkPass): string {
	const { pageName, anchor, isBlockRef } = splitTarget(address, decodeAddress);
	if (pageName === "") {
		if (anchor !== undefined) return renderAnchor(anchor, label, pass);
		if (isBlockRef) pass.report("block-ref-dropped", address, pass.read(label));
		return label;
	}
	const destination = pass.links.relativeLink(pageName);
	if (destination.problem) {
		pass.report(destination.problem.kind, address, destination.problem.detail ?? pass.read(label));
	}
	if (isBlockRef && destination.kind === "page") pass.report("block-ref-dropped", address, pass.read(label));
	return renderLink(destination, label, anchor, pass);
}

function rewriteImage(label: string, address: string, pass: LinkPass): string {
	if (address === "") {
		pass.report("image-not-found", `![${label}]()`);
		return label;
	}
	if (isExternal(address)) return renderImage(address, label, pass);
	const { pageName } = splitTarget(address, decodeAddress);
	if (isImage(pageName)) return renderImage(pageName, label, pass);
	const isLink = pageName === "" || !pass.links.relativeLink(pageName).problem;
	if (isLink) pass.report("embed-not-supported", address);
	return rewriteLink(label || escapeMarkdown(decodeAddress(address)), address, pass);
}

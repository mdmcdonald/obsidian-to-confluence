/**
 * Preprocessing passes for Obsidian-specific markdown syntax that the bundled
 * @markdown-confluence/lib parser does not understand (it is plain CommonMark
 * with `html: false`):
 *
 *   - Comments  %%...%%   → stripped entirely (hidden in Obsidian reading view).
 *   - Wikilinks [[Page]]  → an inline-code sentinel carrying the *resolved*
 *                           Confluence page title / anchor / display text, which
 *                           AdfToStorageFormat decodes into an <ac:link> macro.
 *   - Relative markdown links to notes, FOLDERS and non-markdown assets → the
 *                           same sentinel, or a rewritten href, or plain text.
 *
 * Links are resolved here (not in AdfToStorageFormat) because this is the only
 * stage with access to the source file path + the title-dedup map, both of
 * which are required to map a link target to the exact Confluence page title.
 *
 * Both passes run on text segments only (see markdownTokenizer) so syntax inside
 * code spans / fences is preserved.
 */

import { transformText } from "./markdownTokenizer";
import type { LinkDiagnosticKind } from "./linkDiagnostics";

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

// Obsidian comments: inline `%%comment%%` and multi-line `%%\n...\n%%`.
// Non-greedy so the shortest span between two `%%` is removed (comments do not
// nest in Obsidian).
const COMMENT_RE = /%%[\s\S]*?%%/g;

export function preprocessComments(md: string): string {
	return transformText(md, (t) => t.replace(COMMENT_RE, ""));
}

// ---------------------------------------------------------------------------
// Table cells: a cell whose content starts with ">" (e.g. "| >= 0.95 |") is
// mis-parsed as a blockquote, dropping the ">" and indenting the value. Escape
// a ">" that begins a cell so it stays literal. Common in engineering tables
// (thresholds like ">= 0.95", "> 100 km").
// ---------------------------------------------------------------------------

export function preprocessTableCells(md: string): string {
	return transformText(md, (text) =>
		text
			.split("\n")
			.map((line) => (/\|.*\|/.test(line) ? line.replace(/(\|[\t ]*)>/g, "$1\\>") : line))
			.join("\n"),
	);
}

// ---------------------------------------------------------------------------
// Wikilinks
// ---------------------------------------------------------------------------

export interface LinkProblem {
	kind: LinkDiagnosticKind;
	/** What the author needs to know beyond the target, such as the candidates. */
	detail?: string;
}

/** Where a link goes once the page is published. */
export type LinkDestination =
	/** A Confluence page. It can still have a problem, such as an ambiguous target. */
	| { kind: "page"; title: string; problem?: LinkProblem }
	/** A file attached to the page the link is on. */
	| { kind: "attachment"; filename: string; problem?: undefined }
	| { kind: "url"; href: string; problem?: undefined }
	/** Nowhere: only the link's text is published. */
	| { kind: "text"; problem: LinkProblem };

/** Decides where the links on one page go (see linkResolver.ts). */
export interface PageLinks {
	/** `[[target]]`, without its #heading and |alias. */
	wikilink(target: string): LinkDestination;
	/** `[text](target)` with a path as its target, decoded and without its #heading. */
	relativeLink(target: string): LinkDestination;
}

/** Called for every link that does not lead where the author pointed it. */
export type ReportLink = (kind: LinkDiagnosticKind, target: string, detail?: string) => void;

export interface WikilinkPayload {
	/**
	 * "page": link to another Confluence page.
	 * "anchor": same-page anchor.
	 * "attachment": link to a file attached to THIS page.
	 */
	kind: "page" | "anchor" | "attachment";
	/** Target page title for kind "page". */
	title?: string;
	/** Attachment filename for kind "attachment". */
	filename?: string;
	/** Verbatim heading text for a heading link, if any. */
	anchor?: string;
	/** Plain-text display shown for the link. */
	display: string;
}

export const WIKILINK_SENTINEL_PREFIX = "confluence-wikilink:";

function toBase64(s: string): string {
	if (typeof Buffer !== "undefined") {
		return Buffer.from(s, "utf8").toString("base64");
	}
	// Browser/Electron-renderer fallback: btoa is latin1-only, so round-trip
	// through percent-encoding to survive multi-byte UTF-8.
	return btoa(unescape(encodeURIComponent(s)));
}

function fromBase64(b: string): string {
	if (typeof Buffer !== "undefined") {
		return Buffer.from(b, "base64").toString("utf8");
	}
	return decodeURIComponent(escape(atob(b)));
}

export function encodeWikilink(payload: WikilinkPayload): string {
	return "`" + WIKILINK_SENTINEL_PREFIX + toBase64(JSON.stringify(payload)) + "`";
}

export function decodeWikilink(sentinelText: string): WikilinkPayload | null {
	if (!sentinelText.startsWith(WIKILINK_SENTINEL_PREFIX)) return null;
	const encoded = sentinelText.substring(WIKILINK_SENTINEL_PREFIX.length);
	try {
		return JSON.parse(fromBase64(encoded)) as WikilinkPayload;
	} catch {
		return null;
	}
}

// ---------------------------------------------------------------------------
// Metadata panel (frontmatter → Confluence Page Properties macro)
// ---------------------------------------------------------------------------

/** A single rendered value in the metadata panel: plain text or a page link. */
export interface MetaValue {
	text: string;
	link?: { title: string; anchor?: string; display: string };
}
export interface MetaField {
	label: string;
	values: MetaValue[];
}

/** Fenced-code language used to smuggle the metadata payload past the parser. */
export const METADATA_FENCE_LANG = "confluence-metadata";

/** Encode metadata fields as a fenced code block (survives the markdown parser). */
export function encodeMetadataBlock(fields: MetaField[]): string {
	return "```" + METADATA_FENCE_LANG + "\n" + toBase64(JSON.stringify(fields)) + "\n```";
}

export function decodeMetadataBlock(base64Body: string): MetaField[] | null {
	try {
		return JSON.parse(fromBase64(base64Body.trim())) as MetaField[];
	} catch {
		return null;
	}
}

// [[ ... ]] not preceded by "!" (embeds/transclusions) or "[" (so the inner
// "[[" of a "[[[" run is not matched). Inner content has no newline and does
// not start with "[". Non-greedy stop at the first "]]".
const WIKILINK_RE = /(?<![![])\[\[(?!\[)([^\n]*?)\]\]/g;

export interface ParsedWikilink {
	pageName: string; // "" for a same-file link ([[#heading]])
	anchor?: string; // heading text (verbatim), undefined for block refs
	isBlockRef: boolean; // [[Page#^blockId]]
	alias?: string;
}

/** Split the inside of a wikilink into its page, heading and alias. */
export function parseWikilink(inner: string): ParsedWikilink {
	// Alias: everything after the first "|".
	const pipeIdx = inner.indexOf("|");
	const targetPart = pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner;
	const aliasRaw = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : undefined;
	const alias = aliasRaw && aliasRaw.length > 0 ? aliasRaw : undefined;

	// Heading / block fragment: everything after the first "#".
	const hashIdx = targetPart.indexOf("#");
	const pageName = hashIdx >= 0 ? targetPart.slice(0, hashIdx).trim() : targetPart.trim();
	const fragment = hashIdx >= 0 ? targetPart.slice(hashIdx + 1).trim() : "";

	let anchor: string | undefined;
	let isBlockRef = false;
	if (fragment.length > 0) {
		if (fragment.startsWith("^")) {
			isBlockRef = true; // block reference — no Confluence equivalent
		} else {
			anchor = fragment;
		}
	}
	return { pageName, anchor, isBlockRef, alias };
}

function defaultDisplay(parsed: ParsedWikilink): string {
	if (parsed.alias) return parsed.alias;
	if (parsed.pageName.length === 0) {
		// Same-file link: [[#Heading]] shows the heading.
		return parsed.anchor ?? "";
	}
	if (parsed.anchor) return `${parsed.pageName} > ${parsed.anchor}`;
	return parsed.pageName;
}

function renderLink(destination: LinkDestination, display: string, anchor: string | undefined): string {
	switch (destination.kind) {
		case "page":
			return encodeWikilink({ kind: "page", title: destination.title, anchor, display });
		case "attachment":
			return encodeWikilink({ kind: "attachment", filename: destination.filename, display });
		case "url":
			return `[${display}](${destination.href})`;
		case "text":
			return display;
	}
}

export function preprocessWikilinks(md: string, links: PageLinks, report: ReportLink): string {
	return transformText(md, (text) =>
		text.replace(WIKILINK_RE, (whole, inner: string) => {
			const trimmedInner = inner.trim();
			if (trimmedInner.length === 0) return whole; // "[[]]" — leave as-is
			// [[mention:...]] is a library-specific feature; let the library
			// handle it rather than treat it as a page link.
			if (trimmedInner.startsWith("mention:")) return whole;

			const parsed = parseWikilink(inner);
			const display = defaultDisplay(parsed) || trimmedInner;

			// Same-file link ([[#Heading]] / [[#^block]]).
			if (parsed.pageName.length === 0) {
				if (parsed.isBlockRef || !parsed.anchor) {
					report("block-ref-dropped", trimmedInner, display);
					return display;
				}
				return encodeWikilink({ kind: "anchor", anchor: parsed.anchor, display });
			}

			const destination = links.wikilink(parsed.pageName);
			if (destination.problem) report(destination.problem.kind, trimmedInner, destination.problem.detail ?? display);
			if (parsed.isBlockRef && destination.kind === "page") report("block-ref-dropped", trimmedInner, display);
			return renderLink(destination, display, parsed.anchor);
		}),
	);
}

// Markdown links to vault files: [text](../path/Page.md) / (Page.md#Heading),
// plus folder links ([text](../radar/)) and asset links ([script](run.py)).
// These are real cross-references but render as dead links (href="#") in
// Confluence, so each is resolved to a page link, an attachment link, an
// external URL or plain text. Link text allows one level of nested brackets
// ([Type [Enum]](x.md)).
const MD_FILE_LINK_RE = /(?<!!)\[((?:[^\][\n]|\[[^\]\n]*\])+)\]\(([^)\s]+?)(#[^)\s]*)?\)/g;

export function preprocessMarkdownLinks(md: string, links: PageLinks, report: ReportLink): string {
	return transformText(md, (text) =>
		text.replace(MD_FILE_LINK_RE, (whole, label: string, url: string, frag: string | undefined) => {
			if (/^[a-z]+:/i.test(url) || url.startsWith("#") || url.startsWith("//")) {
				return whole; // external/scheme/protocol-relative/same-page — leave alone
			}
			let target: string;
			try {
				target = decodeURIComponent(url);
			} catch {
				target = url;
			}

			const destination = links.relativeLink(target);
			if (destination.problem) report(destination.problem.kind, url, destination.problem.detail ?? label);
			// Confluence has heading anchors but no equivalent for Obsidian block refs.
			const anchor = frag?.slice(1);
			return renderLink(destination, label, anchor?.startsWith("^") ? undefined : anchor);
		}),
	);
}

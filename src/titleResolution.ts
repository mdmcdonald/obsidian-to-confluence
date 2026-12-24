/**
 * Page-title resolution (F1).
 *
 * The Confluence page title IS the navigation label a reader clicks, so it must
 * come from the author's frontmatter wherever one exists rather than from the
 * filename. This module owns the precedence chain, the normalisation applied to
 * a raw title, and the removal of a first heading that repeats the title.
 *
 * Pure (no Obsidian, no library) so it can be unit-tested.
 */
import { overwriteComments } from "./comments";
import { firstHeading } from "./markdownBlocks";
import { plainText } from "./plainText";
import { INVISIBLE } from "./sentinels";
import { stripQuotes } from "./text";

/** Where a page's title comes from, before `connie-title` overrides. */
export type TitleSource = "frontmatter" | "first-heading" | "filename";

/**
 * What Confluence tells titles in a space apart by. "Radar" and "radar" cannot both
 * exist there (CONFSERVER-28867), and looking one up finds the other (CONFSERVER-54813).
 */
export function titleKey(title: string): string {
	return title.toLowerCase();
}

/** Confluence rejects titles longer than 255 characters. */
export const MAX_TITLE_LENGTH = 255;

/** Which rule produced the title. */
export type ResolvedTitleSource = "connie-title" | "frontmatter" | "first-heading" | "filename";

export interface ResolvedTitle {
	title: string;
	source: ResolvedTitleSource;
	/** True when the title was longer than 255 chars and had to be shortened. */
	truncated: boolean;
}

// Leading decoration authors put in front of a heading: emoji, pictographs, arrows and
// other symbols (▪ → ★ ✅ …), plus any whitespace around them. An emoji can end in
// characters that are invisible on their own. "$HOME", "+1" and "≤ 3" are text.
const LEADING_DECORATION_RE =
	/^(?:[\p{Extended_Pictographic}\p{So}\p{Emoji_Modifier}\u2190-\u21FF\u27F0-\u27FF\s]|[\uFE0E\uFE0F\u200D])+/u;

/** Remove leading emoji / symbol decoration from a title or heading. */
export function stripLeadingSymbols(value: string): string {
	return value.replace(LEADING_DECORATION_RE, "");
}

/**
 * Normalise a frontmatter title: stringify, strip surrounding quotes (YAML that
 * arrives pre-quoted) and collapse whitespace. Returns "" when nothing usable
 * remains, so the caller can fall through to the next source.
 */
function frontmatterTitle(value: unknown): string {
	if (value == null) return "";
	// Dates arrive as Date objects from the YAML parser; ISO is the least
	// surprising rendering and stays stable across runs.
	return collapseWhitespace(stripQuotes(value instanceof Date ? value.toISOString() : String(value)));
}

function collapseWhitespace(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

/** Shorten an over-long title deterministically (Confluence caps at 255). */
export function truncateTitle(title: string): { title: string; truncated: boolean } {
	if (title.length <= MAX_TITLE_LENGTH) return { title, truncated: false };
	return { title: `${title.slice(0, MAX_TITLE_LENGTH - 3)}...`, truncated: true };
}

/**
 * Add a suffix that makes a title unique, shortening the title itself when the
 * two together would be too long for Confluence.
 */
export function withTitleSuffix(title: string, suffix: string): string {
	const room = MAX_TITLE_LENGTH - suffix.length;
	return (title.length <= room ? title : `${title.slice(0, room - 3)}...`) + suffix;
}

interface Heading {
	line: number;
	/** What a reader sees of it. */
	text: string;
	/** Whether it leads somewhere or shows an image, which `text` does not say. */
	hasLink: boolean;
	/** What is in comments on its line. One can go on in the next line. */
	comments: string;
}

/** The first heading that is not in a comment. */
function readFirstHeading(body: string): Heading | undefined {
	const visible = overwriteComments(body);
	const heading = firstHeading(visible);
	if (!heading) return undefined;
	const { line } = heading;
	const visibleLine = visible.split("\n")[line];
	const text = plainText(heading.text.replaceAll(INVISIBLE, ""));
	return {
		line,
		text: collapseWhitespace(stripLeadingSymbols(text)),
		hasLink: /\[\[|\]\(/.test(heading.text),
		comments: body.split("\n")[line].replace(/[^]/g, (char, at: number) => (visibleLine[at] === INVISIBLE ? char : "")),
	};
}

/**
 * Resolve a note's page title, before anything is added to make it unique.
 *
 * Precedence:
 *   1. frontmatter `connie-title` (the library's own override — always wins)
 *   2. frontmatter `title`                    (titleSource "frontmatter")
 *   3. the first body ATX heading             (titleSource "frontmatter" or "first-heading")
 *   4. the file's basename
 *
 * A source that normalises to an empty string falls through to the next one.
 */
export function resolveTitle(
	basename: string,
	frontmatter: Readonly<Record<string, unknown>> | undefined,
	body: string,
	titleSource: TitleSource,
): ResolvedTitle {
	const finish = (title: string, source: ResolvedTitleSource): ResolvedTitle => ({ ...truncateTitle(title), source });

	const connie = frontmatterTitle(frontmatter?.["connie-title"]);
	if (connie) return finish(connie, "connie-title");

	if (titleSource === "frontmatter") {
		const title = frontmatterTitle(frontmatter?.["title"]);
		if (title) return finish(title, "frontmatter");
	}

	if (titleSource !== "filename") {
		const heading = readFirstHeading(body)?.text;
		if (heading) return finish(heading, "first-heading");
	}

	return finish(collapseWhitespace(basename) || basename, "filename");
}

/** A remark that the author put behind a title, such as "(draft)". */
const REMARK_RE = /\([^()]*\)$/;

/**
 * What a title and a heading that repeats it share: not their case, an emoji in front, or
 * a colon or dash between words. A file name cannot have a colon, so authors leave it out.
 */
function sharedText(value: string): string {
	return collapseWhitespace(stripLeadingSymbols(value))
		.replace(/ ?[:–—-] /g, " ")
		.toLowerCase();
}

/**
 * Remove a note's first heading, and one blank line after it, when it says nothing that
 * the page's title does not say. Confluence shows the title above the text.
 *
 * @param title the title before anything was added to make it unique, because that is
 *   what the author's heading repeats.
 */
export function removeRepeatedHeading(body: string, title: string): string {
	const heading = readFirstHeading(body);
	const text = sharedText(heading?.text ?? "");
	if (!heading || heading.hasLink || text === "") return body;
	if (![title, title.replace(REMARK_RE, "")].some((candidate) => sharedText(candidate) === text)) return body;

	const lines = body.split("\n");
	const blankAfter = lines[heading.line + 1]?.trim() === "";
	if (heading.comments !== "") lines[heading.line] = heading.comments;
	else lines.splice(heading.line, blankAfter ? 2 : 1);
	return lines.join("\n");
}

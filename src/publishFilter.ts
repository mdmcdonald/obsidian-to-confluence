/**
 * Which notes are published, and the exclusion patterns behind that decision (F3).
 *
 * `connie-publish: false` has to be written into every note it excludes. Most
 * exclusions of a large vault are structural ("everything under _templates"), so
 * they belong in one list, in the settings or in a file of the vault.
 */

import { asInVault, foldersAbove, isPathInFolder, relativeTo } from "./paths";
import type { Frontmatter } from "./propertyLists";
import { errorText, frontmatterBlock, noteBody, withUnixLines } from "./text";

/** A compiled predicate: true when the (publish-folder-relative) path is excluded. */
export type ExcludePredicate = (relativePath: string) => boolean;

interface CompiledPattern {
	regex: RegExp;
	negated: boolean;
}

const WILDCARDS: Record<string, string> = {
	"**/": "(?:[^/]+/)*", // also no folder at all, so "**/x" matches "x"
	"**": ".*",
	"*": "[^/]*",
	"?": "[^/]",
};

/** A wildcard, a character class, or a sign that means something else in a regular expression. */
const GLOB_TOKEN = /\*\*\/|\*\*|[*?]|\[([^\]]+)\]|[\\^$.|+(){}[]/g;

/**
 * Convert one glob to an anchored RegExp source.
 *
 *   `**` matches across directory separators, `*` and `?` do not,
 *   `[abc]` / `[!abc]` are character classes,
 *   a trailing `/` means "everything under this directory",
 *   a pattern with no other `/` matches at any depth (like .gitignore),
 *   a leading `/` anchors to the publish folder, and a leading `./` is ignored.
 */
function globToRegExpSource(glob: string): string {
	let pattern = glob.replace(/^\.\//, "");
	const isDirectory = pattern.endsWith("/");
	if (isDirectory) pattern = pattern.replace(/\/+$/, "");
	const isAnchored = pattern.includes("/");
	pattern = pattern.replace(/^\/+/, "");
	if (!isAnchored) pattern = `**/${pattern}`;
	if (isDirectory) pattern = `${pattern}/**`;

	const source = pattern.replace(GLOB_TOKEN, (token, characters?: string) => {
		if (characters === undefined) return WILDCARDS[token] ?? `\\${token}`;
		return `[${characters.replace(/^!/, "^").replace(/\\/g, "\\\\")}]`;
	});
	return `^${source}$`;
}

/**
 * What a line of a list has when it is not one pattern. Read as a pattern, it would leave out nothing,
 * without a word. A name can look like that too, and then needs a "?" in place of the sign.
 */
const NOT_ONE_PATTERN = new RegExp(
	[
		/^(?:[-+•–—>]\s|exclude:|---$|\{|\[?")/, // the format of another list
		/^'.*'$|^[“”„«‘’].*[“”»‘’]$|[,"]$/, // quotes around the pattern, or a comma after it
		/\/\*{0,2}[,;|]|\/\s|\/\*\*\s+\S*\/|\.(?:md|canvas|base)\s*[,;|]|\.\w+,\s*[*!]|\{[^}]*,/, // two patterns
		/[\p{Cc}\\]/u, // the backslash of a Windows path, or what YAML makes of one
	]
		.map(({ source }) => source)
		.join("|"),
	"u",
);
/** A line of a note that is an item of a list, a link or code. But "1. Inbox/" can be the name of a folder. */
const NOT_PATTERN_IN_NOTE = /^[^\S\n]*(?:\*[^\S\n]|(?:\d+[.)][^\S\n]+)?(?:!?\[\[|!?\[[^\]\n]*\]\(|`+[^`\n]+`)).*/m;
const CHARACTER_CLASS = /\[[^\]/"]+\]/g;

/**
 * Compile a pattern list into a single predicate. Patterns are applied in
 * order and the LAST match wins, so a `!` negation after a broad exclusion
 * re-includes what it names. Matching is case-sensitive and uses POSIX
 * separators, against the path relative to the configured publish folder.
 *
 * A pattern also matches a path when it matches one of the path's ancestor
 * directories, so a bare `_templates` excludes everything inside it.
 *
 * @returns the predicate, and the patterns it cannot read, which it leaves out.
 */
export function compileExcludes(patterns: readonly string[]): { excludes: ExcludePredicate; invalid: string[] } {
	const compiled: CompiledPattern[] = [];
	const invalid: string[] = [];
	for (const raw of patterns) {
		const trimmed = asInVault(raw);
		if (!trimmed) continue;
		const negated = trimmed.startsWith("!");
		const body = negated ? trimmed.slice(1).trim() : trimmed;
		if (!body) continue;
		if (NOT_ONE_PATTERN.test(body.replace(CHARACTER_CLASS, "?"))) {
			invalid.push(raw);
			continue;
		}
		try {
			compiled.push({ regex: new RegExp(globToRegExpSource(body)), negated });
		} catch {
			invalid.push(raw); // a range such as [z-a]
		}
	}

	const excludes = (relativePath: string): boolean => {
		const candidates = [relativePath, ...foldersAbove(relativePath)];
		let excluded = false;
		for (const { regex, negated } of compiled) {
			if (candidates.some((c) => regex.test(c))) excluded = !negated;
		}
		return excluded;
	};
	return { excludes, invalid };
}

/** A pattern without quotes that YAML would take for a sign of its own, or for a number. */
const BARE_PATTERN = /^([ \t]*-[ \t]+|exclude:[ \t]+)(\*.*?|!(?!!).*?|\d+)(?=[ \t]*(?:[ \t]#.*)?$)/gm;

/**
 * Read exclusion patterns out of a vault file.
 *
 * A file whose name ends in .yaml or .yml has them under its top-level key `exclude:`, as a list
 * or as a single text. In any other file every line is a pattern, and `#` starts a comment. The list
 * in a note starts below the properties.
 *
 * Throws when a YAML file has no such list, or an entry that is not one text, and when a note
 * has the list in another place or form. Leaving that out would publish what the file was
 * written to hold back.
 *
 * @param readYaml throws when the text is not valid YAML.
 */
export function parseExcludeFile(content: string, path: string, readYaml: (text: string) => unknown): string[] {
	const text = withUnixLines(content);
	if (/\.md$/i.test(path)) return patternsInNote(text, readYaml);
	if (!/\.ya?ml$/i.test(path)) return patternsInText(text);
	try {
		return patternsInYaml(text, readYaml);
	} catch (error) {
		throw new Error(
			`${errorText(error)}. Write one "exclude:" list at the top level, and start each line in it with "- " and a pattern in quotes`,
		);
	}
}

function patternsInText(text: string): string[] {
	return text.split("\n").map(patternInLine).filter(Boolean);
}

function patternsInNote(text: string, readYaml: (text: string) => unknown): string[] {
	const problem = problemInProperties(frontmatterBlock(text), readYaml);
	if (problem) {
		throw new Error(`its properties cannot be used: ${problem}. Write each pattern on a line below the properties`);
	}
	const body = noteBody(text);
	const notPattern = NOT_PATTERN_IN_NOTE.exec(body)?.[0];
	if (notPattern === undefined) return patternsInText(body.replace(/^---[ \t]*$/gm, "")); // without its rules
	throw new Error(
		`it has ${JSON.stringify(notPattern.trim())} in place of a pattern. Write only the pattern on the line, or put it in quotes`,
	);
}

/** Why a block is no properties, or which of them looks like the list of patterns. */
function problemInProperties(block: string, readYaml: (text: string) => unknown): string | undefined {
	try {
		const properties = readYaml(block) ?? {};
		if (typeof properties !== "object" || Array.isArray(properties)) return "they are no list of names and values";
		const list = Object.entries(properties).find(
			([name, value]) => /^exclu(?:de[ds]?|sions?)$/i.test(name) && typeof value !== "boolean",
		);
		return list && `"${list[0]}" looks like the list of patterns`;
	} catch (error) {
		return errorText(error);
	}
}

function patternsInYaml(text: string, readYaml: (text: string) => unknown): string[] {
	const withQuotes = text
		.replace(BARE_PATTERN, (line: string, before: string, pattern: string) => {
			const isAlias = text.includes(` &${pattern.slice(1)}`);
			return pattern.length > 1 && isAlias ? line : before + JSON.stringify(pattern);
		})
		.replace(/\n---\s*$/, "\n"); // written like the properties of a note
	const file = readYaml(withQuotes);
	if (typeof file !== "object" || file === null || !("exclude" in file)) throw new Error("it has no such list");

	const onOneLine = (part: string) => part.replace(/\s+/g, " ").trim();
	const allOnOneLine = onOneLine(text);
	const isPattern = (entry: string) => {
		// Without the space after a dash, or the dash or comma between them, YAML makes one text of several lines.
		if (entry === file.exclude && entry.startsWith("-")) return false;
		const line = entry.replace(/\n+$/, ""); // YAML ends a text after "exclude: >" with one
		if (text.includes(line)) return true;
		// "Work\_drafts" and "\templates" in quotes have such a character in place of the backslash.
		return !/[\p{Cc}\p{Zl}\p{Zp}\u00a0]/u.test(line) && !allOnOneLine.includes(onOneLine(line));
	};
	return [file.exclude ?? []].flat().map((entry: unknown) => {
		if (entry === null || entry === "") throw new Error("the list has an empty entry");
		if (typeof entry === "string" && isPattern(entry)) return entry;
		throw new Error(`the list has ${JSON.stringify(entry)} in place of a pattern`);
	});
}

/** The pattern in a line of a plain-text list, without its quotes and the comment after it. */
function patternInLine(line: string): string {
	const quoted = /^\s*(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/.exec(line);
	return quoted ? (quoted[1] ?? quoted[2]) : line.replace(/(^|[ \t])#.*$/, "").trim();
}

// ---------------------------------------------------------------------------
// The publish decision
// ---------------------------------------------------------------------------

/**
 * Whether a note is published, and if not, why:
 *
 *   `not-a-note`   a drawing, or the generated dry-run report
 *   `not-indexed`  Obsidian has not read the note's frontmatter yet
 *   `unreadable`   it cannot be read, or its frontmatter is no list of names and values, so its choices are unknown
 *   `opted-out`    `connie-publish: false`
 *   `excluded`     an exclusion pattern matches
 *   `out-of-scope` outside the publish folder, and not opted in
 *   `not-a-page`   meant to be a blog post, by its `connie-content-type`
 */
export type PublishStatus =
	| "published"
	| "not-a-note"
	| "not-indexed"
	| "unreadable"
	| "opted-out"
	| "excluded"
	| "out-of-scope"
	| "not-a-page";

/** Where "Check Confluence links and titles" writes its report, which is never published. */
export const CHECK_REPORT_PATH = "_confluence-check.md";

export interface PublishScope {
	/** The configured folder. Empty or "/" is the whole vault. */
	folderToPublish: string;
	/** Compiled exclusion patterns, matched relative to the publish folder. */
	excludes: ExcludePredicate;
	/** Notes that cannot be read, or whose frontmatter is no list of names and values. */
	unreadable: ReadonlySet<string>;
}

/** Excalidraw keeps drawings in markdown files that hold compressed JSON. */
function isDrawing(path: string, frontmatter: Frontmatter | undefined): boolean {
	return /\.excalidraw(\.md)?$/i.test(path) || frontmatter?.["excalidraw-plugin"] !== undefined;
}

/** Whether an exclusion pattern matches, whatever the note's own frontmatter says. */
export function matchesExclusion(path: string, scope: PublishScope): boolean {
	return isPathInFolder(path, scope.folderToPublish) && scope.excludes(relativeTo(scope.folderToPublish, path));
}

/**
 * Decide whether one note is published. `connie-publish` in the frontmatter is
 * the author's own decision, so it beats both the publish folder and a pattern.
 * `cache` is Obsidian's metadata for the note, or null when it has none yet.
 */
export function publishStatus(
	path: string,
	cache: { frontmatter?: Frontmatter } | null,
	scope: PublishScope,
): PublishStatus {
	if (path === CHECK_REPORT_PATH || isDrawing(path, cache?.frontmatter)) return "not-a-note";
	if (!cache) return "not-indexed";
	if (scope.unreadable.has(path)) return "unreadable";
	const choice = cache.frontmatter?.["connie-publish"];
	// Also as text: publishing a note that its author wants to keep back is the worse mistake.
	if (/^\s*(?:false|no|off)\s*$/i.test(String(choice))) return "opted-out";
	if (choice !== true) {
		if (!isPathInFolder(path, scope.folderToPublish)) return "out-of-scope";
		if (matchesExclusion(path, scope)) return "excluded";
	}
	return (cache.frontmatter?.["connie-content-type"] ?? "page") === "page" ? "published" : "not-a-page";
}

/** Why a note is not published, in the words that the results and the report of the check use. */
export const NOT_PUBLISHED_REASON: Record<Exclude<PublishStatus, "published">, string> = {
	"not-a-note": "This file is a drawing or the generated check report, which are never published.",
	"not-indexed": "Obsidian has not indexed this note yet. Try again in a moment.",
	unreadable:
		"This note or its properties cannot be read. Check the block at the top of the note, and that Obsidian can open it.",
	"opted-out": "Publishing is turned off for this note (connie-publish: false).",
	excluded: "An exclusion pattern matches this note. Add connie-publish: true to publish it anyway.",
	"out-of-scope": 'This note is outside "Folder to publish". Add connie-publish: true to publish it anyway.',
	"not-a-page":
		"Its connie-content-type is not page, and the plugin only publishes pages. To publish the note as a page, " +
		"remove connie-content-type from it. If its connie-page-id is the number of a blog post, remove that too.",
};

/** Thrown for a note that was to be published, but whose author has changed that since. */
export class NotPublishedError extends Error {
	constructor(status: Exclude<PublishStatus, "published">) {
		super(NOT_PUBLISHED_REASON[status]);
	}
}

/**
 * What becomes of the page that a note had before. An excluded note gives its page up, because
 * its author wants that. A held-back note keeps it: nobody chose to unpublish the note.
 */
const STANDING: Record<PublishStatus, "published" | "excluded" | "held back" | "never a page"> = {
	published: "published",
	"not-a-note": "never a page",
	"not-indexed": "held back",
	unreadable: "held back",
	"opted-out": "excluded",
	excluded: "excluded",
	"out-of-scope": "held back",
	"not-a-page": "held back",
};

/** Whether the author chose not to publish a note with this status. */
export function isExcluded(status: PublishStatus): boolean {
	return STANDING[status] === "excluded";
}

/** Whether a note with this status is not published now, although nobody chose that. The page it has remains its own. */
export function isHeldBack(status: PublishStatus): boolean {
	return STANDING[status] === "held back";
}

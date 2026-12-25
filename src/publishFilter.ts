/**
 * Which notes are published, and the exclusion patterns behind that decision (F3).
 *
 * `connie-publish: false` has to be written into every note it excludes. Most
 * exclusions of a large vault are structural ("everything under _templates"), so
 * they belong in one list, in the settings or in a file of the vault.
 */

import { foldersAbove, isPathInFolder, relativeTo } from "./paths";
import type { Frontmatter } from "./propertyLists";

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
 * Compile a pattern list into a single predicate. Patterns are applied in
 * order and the LAST match wins, so a `!` negation after a broad exclusion
 * re-includes what it names. Matching is case-sensitive and uses POSIX
 * separators, against the path relative to the configured publish folder.
 *
 * A pattern also matches a path when it matches one of the path's ancestor
 * directories, so a bare `_templates` excludes everything inside it.
 *
 * @returns the predicate, and the patterns it leaves out because they mean nothing.
 */
export function compileExcludes(patterns: readonly string[]): { excludes: ExcludePredicate; invalid: string[] } {
	const compiled: CompiledPattern[] = [];
	const invalid: string[] = [];
	for (const raw of patterns) {
		const trimmed = raw.trim();
		if (!trimmed) continue;
		const negated = trimmed.startsWith("!");
		const body = negated ? trimmed.slice(1).trim() : trimmed;
		if (!body) continue;
		try {
			compiled.push({ regex: new RegExp(globToRegExpSource(body)), negated });
		} catch {
			invalid.push(trimmed); // a range such as [z-a]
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
const BARE_PATTERN = /^([ \t]*-[ \t]+|exclude:[ \t]+)([*!].*?|\d+)(?=[ \t]*(?:[ \t]#.*)?$)/gm;

/**
 * Read exclusion patterns out of a vault file.
 *
 * A file whose name ends in .yaml or .yml has them under its top-level key `exclude:`, as a list
 * or as a single text. In any other file every line is a pattern, and `#` starts a comment.
 *
 * Throws when a YAML file has no such list, or an entry that is not one pattern. Leaving that
 * out would publish what the file was written to hold back.
 *
 * @param readYaml throws when the text is not valid YAML.
 */
export function parseExcludeFile(content: string, path: string, readYaml: (text: string) => unknown): string[] {
	if (!/\.ya?ml$/i.test(path)) {
		const lines = content.split(/\r\n?|\n/);
		return lines.map(patternInLine).filter(Boolean);
	}

	const file = readYaml(content.replace(BARE_PATTERN, (_, before, pattern) => before + JSON.stringify(pattern)));
	if (typeof file !== "object" || file === null || !("exclude" in file)) {
		throw new Error('it has no top-level "exclude:" list');
	}
	const entries: unknown[] = [file.exclude ?? []].flat();
	// Without the space after its dash, YAML takes a single entry for a text. It makes one
	// entry of two lines when the dash or the comma between them is missing.
	const isText = !Array.isArray(file.exclude);
	const written = content.replace(/''/g, "'");
	const isBroken = (entry: string) =>
		(isText && entry.startsWith("-")) || (/\s/.test(entry) && !written.includes(entry));
	return entries.map((entry) => {
		if (typeof entry === "string" && entry !== "" && !isBroken(entry)) return entry;
		const shown = entry === null || entry === "" ? "an empty entry" : JSON.stringify(entry);
		throw new Error(`its "exclude:" list has ${shown} in place of a pattern. Put every pattern in quotes`);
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
 *   `unreadable`   it cannot be read, or its frontmatter is not valid YAML, so its choices are unknown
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
	/** Notes that cannot be read, or whose frontmatter is not valid YAML. */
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

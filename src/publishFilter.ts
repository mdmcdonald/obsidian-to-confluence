/**
 * Which notes are published, and the exclusion patterns behind that decision (F3).
 *
 * `connie-publish: false` has to be written into every note it excludes. Most
 * exclusions of a large vault are structural ("everything under _templates"), so
 * they belong in one list, in the settings or in a file of the vault.
 */

import { isPathInFolder, relativeTo } from "./paths";
import { stripQuotes } from "./text";

/** A compiled predicate: true when the (publish-folder-relative) path is excluded. */
export type ExcludePredicate = (relativePath: string) => boolean;

interface CompiledPattern {
	regex: RegExp;
	negated: boolean;
}

/** Regex metacharacters that must be escaped when they appear literally. */
const REGEX_SPECIALS = new Set(["\\", "^", "$", ".", "|", "+", "(", ")", "{", "}"]);

/**
 * Convert one glob to an anchored RegExp source.
 *
 *   `**` matches across directory separators, `*` and `?` do not,
 *   `[abc]` / `[!abc]` are character classes,
 *   a trailing `/` means "everything under this directory",
 *   a pattern with no other `/` matches at any depth (like .gitignore),
 *   a leading `/` anchors to the publish folder, and a leading `./` is ignored.
 */
export function globToRegExpSource(glob: string): string {
	let pattern = glob.replace(/^\.\//, "");
	const isDirectory = pattern.endsWith("/");
	if (isDirectory) pattern = pattern.replace(/\/+$/, "");
	const isAnchored = pattern.includes("/");
	pattern = pattern.replace(/^\/+/, "");
	if (!isAnchored) pattern = `**/${pattern}`;
	if (isDirectory) pattern = `${pattern}/**`;

	let out = "";
	for (let i = 0; i < pattern.length; i++) {
		const ch = pattern[i];
		if (ch === "*") {
			const isDouble = pattern[i + 1] === "*";
			if (isDouble) {
				i++;
				if (pattern[i + 1] === "/") {
					// "**/" also matches zero directories, so "**/x" matches "x".
					i++;
					out += "(?:[^/]+/)*";
				} else {
					out += ".*";
				}
			} else {
				out += "[^/]*";
			}
			continue;
		}
		if (ch === "?") {
			out += "[^/]";
			continue;
		}
		if (ch === "[") {
			const close = pattern.indexOf("]", i + 1);
			if (close > i + 1) {
				let body = pattern.slice(i + 1, close);
				if (body.startsWith("!")) body = `^${body.slice(1)}`;
				out += `[${body.replace(/\\/g, "\\\\")}]`;
				i = close;
				continue;
			}
			out += "\\[";
			continue;
		}
		out += REGEX_SPECIALS.has(ch) ? `\\${ch}` : ch;
	}
	return `^${out}$`;
}

/** Every ancestor directory of a path, deepest last ("a/b/c.md" → ["a", "a/b"]). */
function ancestorPaths(relativePath: string): string[] {
	const parts = relativePath.split("/").filter((s) => s.length > 0);
	const out: string[] = [];
	for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
	return out;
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
		if (!trimmed || trimmed.startsWith("#")) continue;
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
		const candidates = [relativePath, ...ancestorPaths(relativePath)];
		let excluded = false;
		for (const { regex, negated } of compiled) {
			if (candidates.some((c) => regex.test(c))) excluded = !negated;
		}
		return excluded;
	};
	return { excludes, invalid };
}

/** Drop a whole-line or trailing `#` comment. */
function stripComment(line: string): string {
	if (line.trim().startsWith("#")) return "";
	const hash = line.indexOf(" #");
	return hash >= 0 ? line.slice(0, hash) : line;
}

/**
 * Read exclusion patterns out of a vault file.
 *
 * A YAML file uses the top-level key `exclude:` holding a list of strings
 * (block or flow style) or a single string; everything else is treated as plain
 * text, one pattern per line with `#` comments. Deliberately a scanner rather
 * than a YAML parser: patterns are often written without quotes, and `*.canvas` or
 * `!keep/**` is not a plain string in YAML.
 *
 * Throws when a YAML file has no list it can read. Treating that as "nothing is
 * excluded" would publish everything the file was written to hold back.
 */
export function parseExcludeFile(content: string, format: "yaml" | "text"): string[] {
	const lines = content.replace(/\r\n/g, "\n").split("\n").map(stripComment);
	if (format !== "yaml") return lines.map(stripQuotes).filter((entry) => entry.length > 0);

	const start = lines.findIndex((line) => /^exclude:(\s|$)/.test(line));
	if (start < 0) throw new Error('it has no top-level "exclude:" list');
	const value = lines[start].slice("exclude:".length).trim();
	if (value.startsWith("[")) return parseFlowList([value, ...lines.slice(start + 1)].join(" "));
	if (value) return [stripQuotes(value)];

	const out: string[] = [];
	for (const line of lines.slice(start + 1)) {
		if (line.trim() === "") continue;
		const item = /^\s*-\s+(.*)$/.exec(line);
		if (item) {
			const entry = stripQuotes(item[1]);
			if (entry) out.push(entry);
		} else if (/^\s/.test(line)) {
			throw new Error(`"${line.trim()}" under "exclude:" is not a list entry`);
		} else {
			break; // the next top-level key
		}
	}
	return out;
}

/** The entries of a YAML flow list (`["a/**", b]`) at the start of `text`. */
function parseFlowList(text: string): string[] {
	const out: string[] = [];
	const entry = /\s*(?:"([^"]*)"|'([^']*)'|([^,\]]*))\s*([,\]])/y;
	entry.lastIndex = 1; // past the opening bracket
	for (;;) {
		const match = entry.exec(text);
		if (!match) throw new Error('its "exclude:" list has no closing "]"');
		const pattern = (match[1] ?? match[2] ?? match[3]).trim();
		if (pattern) out.push(pattern);
		if (match[4] === "]") return out;
	}
}

/** Choose the parse format from a vault-relative filename. */
export function excludeFileFormat(path: string): "yaml" | "text" {
	return /\.ya?ml$/i.test(path.trim()) ? "yaml" : "text";
}

// ---------------------------------------------------------------------------
// The publish decision
// ---------------------------------------------------------------------------

/**
 * Whether a note is published, and if not, why:
 *
 *   `not-a-note`   a drawing, or the generated dry-run report
 *   `not-indexed`  Obsidian has not read the note's frontmatter yet
 *   `unreadable`   its frontmatter is not valid YAML, so its choices are unknown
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
	/** Notes whose frontmatter is not valid YAML. */
	unreadable: ReadonlySet<string>;
}

type Frontmatter = Readonly<Record<string, unknown>>;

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
	if (choice === false) return "opted-out";
	if (choice !== true) {
		if (!isPathInFolder(path, scope.folderToPublish)) return "out-of-scope";
		if (matchesExclusion(path, scope)) return "excluded";
	}
	return (cache.frontmatter?.["connie-content-type"] ?? "page") === "page" ? "published" : "not-a-page";
}

/** Why a note that was asked for by name is not published, for the results. */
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

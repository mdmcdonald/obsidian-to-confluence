/** Vault paths. Obsidian separates their parts with "/" on every system, and "" is the vault itself. */

export function splitPath(path: string): string[] {
	return path.split("/").filter((part) => part.length > 0);
}

/** The last part of a path. */
export function baseName(path: string): string {
	return splitPath(path).at(-1) ?? "";
}

/** The name of a note without its extension, as Obsidian shows it. */
export function noteName(path: string): string {
	return baseName(path).replace(/\.md$/i, "");
}

/** The folder that holds a file or folder. */
export function parentOf(path: string): string {
	return splitPath(path).slice(0, -1).join("/");
}

/** The folders around a file or folder, outermost first: "a" and "a/b" for "a/b/c.md". */
export function foldersAbove(path: string): string[] {
	const folders = splitPath(path).slice(0, -1);
	return folders.map((_, depth) => folders.slice(0, depth + 1).join("/"));
}

/** A name or pattern someone typed, with its accents and spaces as Obsidian writes them in paths. */
export function asInVault(typed: string): string {
	return typed
		.replace(/[\u00a0\u202f]/g, " ")
		.normalize("NFC")
		.trim();
}

/** A path someone typed, as Obsidian writes paths: "/Docs\\Radar/" becomes "Docs/Radar". */
export function vaultPath(typed: string): string {
	return asInVault(typed)
		.split(/[\\/]+/)
		.filter(Boolean)
		.join("/");
}

/**
 * Whether a file is in a folder. `Docs-old/page.md` is not in `Docs`. Empty and "/"
 * both mean the whole vault.
 */
export function isPathInFolder(filePath: string, folderPath: string): boolean {
	const folder = splitPath(folderPath.trim()).join("/");
	if (!folder) return true;
	const file = splitPath(filePath).join("/");
	return file === folder || file.startsWith(`${folder}/`);
}

/** The deepest folder that holds all of these notes. */
export function commonFolderOf(paths: readonly string[]): string {
	const [first = [], ...others] = paths.map((path) => splitPath(parentOf(path)));
	const differs = first.findIndex((part, index) => others.some((other) => other[index] !== part));
	return first.slice(0, differs < 0 ? undefined : differs).join("/");
}

/** `path` without the parts it shares with the start of `base`. */
export function relativeTo(base: string, path: string): string {
	const from = splitPath(base);
	const parts = splitPath(path);
	const differs = parts.findIndex((part, index) => from[index] !== part);
	return differs < 0 ? "" : parts.slice(differs).join("/");
}

/**
 * The file that a relative link in another file leads to. A link that goes up
 * further than the vault stays in the vault.
 */
export function resolveRelativePath(sourceFilePath: string, target: string): string {
	const parts = splitPath(parentOf(sourceFilePath));
	for (const part of target.split("/")) {
		if (part === "..") parts.pop();
		else if (part !== "" && part !== ".") parts.push(part);
	}
	return parts.join("/");
}

/**
 * Builds the page tree of a batch of notes, with or without folder pages.
 *
 * The library builds its tree from the common path of the notes it is given. A
 * batch is only a part of the publish set, so its common path can be deeper, and
 * folders would go missing. The library also titles a folder page by its bare name,
 * which many folders share. This tree has:
 *
 *   - the common path of the whole publish set as its root, in every batch;
 *   - a unique title for every folder page, taken from its landing note or a
 *     display name, and preceded by the parent folder's only when it has to be;
 *   - a README, an index note or a note named like its folder as the folder's page.
 *
 * The conversion of a note is passed in, so this needs neither the library nor
 * Obsidian.
 */

import type { MarkdownFile } from "@markdown-confluence/lib";
import type { LocalAdfFile } from "@markdown-confluence/lib/dist/Publisher.js";
import { baseName, commonPathOf, parentOf, relativeTo, splitPath } from "./paths";
import { shortHash } from "./text";
import { MAX_TITLE_LENGTH, titleKey, withTitleSuffix } from "./titleResolution";

type PageText = LocalAdfFile["contents"];

/** A page to publish, with the pages below it. */
export interface FolderTreeNode {
	name: string;
	file: LocalAdfFile;
	children: FolderTreeNode[];
}

function stripExt(name: string): string {
	return name.replace(/\.md$/i, "");
}

// --- Structure derivation ---------------------------------------------------

export interface FolderInfo {
	relPath: string; // folder path relative to the common root, e.g. "radar/architecture"
	segments: string[]; // its path segments
	parentRel: string; // parent folder's relPath ("" = a top-level folder)
}

/** A folder with more than one file that could be its landing page. */
export interface LandingConflict {
	folderRelPath: string;
	/** Every candidate, in priority order; the first one is the one used. */
	candidates: string[];
}

export interface DerivedStructure {
	commonPath: string;
	/** All intermediate folders (relative to commonPath), parent-before-child. */
	folders: FolderInfo[];
	/** folderRelPath → the vault path of its README/index/eponymous landing file. */
	indexFileByFolder: Map<string, string>;
	/** Folders where several files qualified as the landing page (F6 reports these). */
	landingConflicts: LandingConflict[];
	/**
	 * The landing file of the publish ROOT, when one exists. Only promoted onto
	 * the configured parent page when `publishRootLanding` is on (F7); it is
	 * never a folder page, because the root has no folder page of its own.
	 */
	rootLandingFile?: string;
}

/**
 * Landing-file priority, highest first. Deterministic (not "first found in
 * vault order") so a folder's page never changes identity between runs.
 */
function landingRank(fileName: string, folderName: string): number {
	const stem = stripExt(fileName).toLowerCase();
	if (stem === "index") return 0;
	if (stem === "readme") return 1;
	if (stem === folderName.toLowerCase()) return 2;
	return -1;
}

/** Whether a note with this name can be the landing page of this folder. */
export function isLandingFileName(fileName: string, folderName: string): boolean {
	return landingRank(fileName, folderName) >= 0;
}

/**
 * Derive the folder hierarchy + per-folder landing file from the FULL set of
 * publishable file paths. Computed once over everything so the result is stable
 * regardless of which subset a batch publishes.
 */
export function deriveStructure(allFilePaths: string[]): DerivedStructure {
	const commonPath = commonPathOf(allFilePaths);
	const folders = new Map<string, FolderInfo>();
	const filesInFolder = new Map<string, string[]>();

	const ensureFolder = (relPath: string) => {
		if (relPath === "" || folders.has(relPath)) return;
		const segments = splitPath(relPath);
		const parentRel = parentOf(relPath);
		ensureFolder(parentRel);
		folders.set(relPath, { relPath, segments, parentRel });
	};

	for (const fp of allFilePaths) {
		const folderRelPath = parentOf(relativeTo(commonPath, fp));
		ensureFolder(folderRelPath);
		const arr = filesInFolder.get(folderRelPath) ?? [];
		arr.push(fp);
		filesInFolder.set(folderRelPath, arr);
	}

	// Identify each folder's landing file by a FIXED priority: index.md, then
	// README.md, then a file named like the folder. A folder with more than one
	// candidate is a diagnostic (the author should pick one) but still resolves
	// deterministically.
	const indexFileByFolder = new Map<string, string>();
	const landingConflicts: LandingConflict[] = [];
	let rootLandingFile: string | undefined;

	const pickLanding = (folderRelPath: string, files: string[], folderName: string) => {
		const ranked = files
			.map((fp) => ({ fp, rank: landingRank(baseName(fp), folderName) }))
			.filter((c) => c.rank >= 0)
			.sort((a, b) => a.rank - b.rank || a.fp.localeCompare(b.fp));
		if (ranked.length === 0) return undefined;
		if (ranked.length > 1) {
			landingConflicts.push({ folderRelPath, candidates: ranked.map((c) => c.fp) });
		}
		return ranked[0].fp;
	};

	for (const [folderRelPath, files] of filesInFolder) {
		if (folderRelPath === "") {
			// The root has no folder page. A landing file here is only usable when
			// `publishRootLanding` promotes it onto the configured parent page (F7);
			// the root folder name is the deepest segment of the common path.
			rootLandingFile = pickLanding("", files, baseName(commonPath));
			continue;
		}
		const landing = pickLanding(folderRelPath, files, baseName(folderRelPath));
		if (landing) indexFileByFolder.set(folderRelPath, landing);
	}

	// Order folders parent-before-child for deterministic title assignment.
	const ordered = [...folders.values()].sort(
		(a, b) => a.segments.length - b.segments.length || a.relPath.localeCompare(b.relPath),
	);

	return {
		commonPath,
		folders: ordered,
		indexFileByFolder,
		landingConflicts,
		...(rootLandingFile ? { rootLandingFile } : {}),
	};
}

// --- Folder title assignment (parent-qualified, collision-safe) -------------

/** Where a folder's final title came from — surfaced in the dry-run report. */
export type FolderTitleOrigin = "landing" | "display-map" | "segment" | "qualified" | "hash";

export interface FolderTitleOptions {
	/**
	 * The title this folder would like: its landing file's resolved title, or a
	 * display-name override. Returning undefined keeps the bare segment name.
	 */
	preferredTitle?: (folderRelPath: string) => { title: string; origin: FolderTitleOrigin } | undefined;
}

export interface FolderTitleResult {
	titles: Map<string, string>;
	origins: Map<string, FolderTitleOrigin>;
}

/**
 * Assign a unique title to every folder.
 *
 * A folder keeps its preferred title (landing file title, display-name entry,
 * or bare segment name) only if no other folder and no file page uses it.
 * Otherwise every folder that shares the title is qualified with its parent's
 * title ("Radar Architecture / Operational functions (L1A)"), going further up
 * as needed, with "Name (hash)" as the last resort.
 *
 * All of them are qualified, not all but the first, so which folder gets which
 * title does not depend on their order. The first clash does still retitle the
 * folder that had the plain name. Its page is then a new one, unless a landing
 * note carries the page id, and publishHash moves the unchanged notes to it.
 *
 * The qualifier is the ancestor's preferred title, not its final one, so a
 * parent that was itself qualified does not drag that into every descendant.
 */
export function computeFolderTitles(
	folders: FolderInfo[],
	takenTitles: Iterable<string>,
	opts: FolderTitleOptions = {},
): FolderTitleResult {
	const fileTitles = new Set([...takenTitles].map(titleKey));

	// Resolve each folder's preferred title first, so collisions are counted on
	// the titles we actually intend to publish, not on raw path segments.
	const preferred = new Map<string, string>();
	const origins = new Map<string, FolderTitleOrigin>();
	for (const f of folders) {
		const pref = opts.preferredTitle?.(f.relPath);
		const seg = baseName(f.relPath);
		preferred.set(f.relPath, pref?.title || seg);
		origins.set(f.relPath, pref?.title ? pref.origin : "segment");
	}

	const baseCount = new Map<string, number>();
	for (const f of folders) {
		const b = titleKey(preferred.get(f.relPath) as string);
		baseCount.set(b, (baseCount.get(b) ?? 0) + 1);
	}

	const taken = new Set<string>(fileTitles);
	const result = new Map<string, string>();

	for (const f of folders) {
		const base = preferred.get(f.relPath) as string;
		const mustQualify = (baseCount.get(titleKey(base)) ?? 0) > 1 || fileTitles.has(titleKey(base));
		let chosen: string | undefined;
		let origin: FolderTitleOrigin = origins.get(f.relPath) ?? "segment";

		if (!mustQualify && !taken.has(titleKey(base))) {
			chosen = base;
		} else {
			// Walk up the ancestry, prefixing each ancestor's PREFERRED title, so
			// the qualifier a reader sees names the page they'd click through.
			const ancestors: string[] = [];
			for (let rel = f.parentRel; rel; rel = parentOf(rel)) ancestors.push(preferred.get(rel) ?? baseName(rel));
			for (let depth = 1; depth <= ancestors.length; depth++) {
				const candidate = [...ancestors.slice(0, depth).reverse(), base].join(" / ");
				if (!taken.has(titleKey(candidate)) && candidate.length <= MAX_TITLE_LENGTH) {
					chosen = candidate;
					origin = "qualified";
					break;
				}
			}
		}

		if (chosen === undefined) {
			let suffix = ` (${shortHash(f.relPath)})`;
			while (taken.has(titleKey(withTitleSuffix(base, suffix)))) suffix += "_";
			chosen = withTitleSuffix(base, suffix);
			origin = "hash";
		}

		taken.add(titleKey(chosen));
		result.set(f.relPath, chosen);
		origins.set(f.relPath, origin);
	}
	return { titles: result, origins };
}

/**
 * The file-page titles a folder title must not collide with.
 *
 * A landing file is not a page of its own — it IS its folder's page — so its
 * title must not count as "taken by a file" when its folder asks for that very
 * title. Without this, every folder titled from its landing collides with
 * itself and is qualified or hashed ("Radar / Radar Architecture",
 * "Domain Knowledge (e79397)"). The promoted root landing is excluded for the
 * same reason: it becomes the parent page, not a sibling.
 */
export function titlesExcludingLandings(
	titlesByPath: ReadonlyMap<string, string>,
	structure: Pick<DerivedStructure, "indexFileByFolder">,
	alsoExclude: Iterable<string> = [],
): string[] {
	const landings = new Set<string>(structure.indexFileByFolder.values());
	for (const path of alsoExclude) landings.add(path);
	const out: string[] = [];
	for (const [path, title] of titlesByPath) {
		if (!landings.has(path)) out.push(title);
	}
	return out;
}

// --- Children Display macro (F11) ------------------------------------------

export type ChildrenMacroMode = "off" | "container-only" | "generated-landings" | "all";

/**
 * A Children Display macro as an ADF inlineExtension, which
 * AdfToStorageFormat.convertExtension renders as `<ac:structured-macro
 * ac:name="children">`. Depth 1 + title sort gives a folder page a clickable
 * index of its immediate children.
 */
export function childrenMacroNode(): PageText["content"][number] {
	return {
		type: "paragraph",
		content: [
			{
				type: "inlineExtension",
				attrs: {
					extensionType: "com.atlassian.confluence.macro.core",
					extensionKey: "children",
					parameters: {
						macroParams: {
							depth: { value: "1" },
							sort: { value: "title" },
						},
					},
				},
			},
		],
	};
}

/** Whether a folder page in this mode gets a Children Display macro appended. */
export function wantsChildrenMacro(mode: ChildrenMacroMode, hasLanding: boolean, generatedLanding: boolean): boolean {
	switch (mode) {
		case "off":
			return false;
		case "all":
			return true;
		case "container-only":
			return !hasLanding;
		case "generated-landings":
			return hasLanding && generatedLanding;
	}
}

// --- Tree assembly ----------------------------------------------------------

interface Conversion {
	convertFile(note: MarkdownFile): LocalAdfFile;
	/** The text of a folder page without a landing note. */
	folderFileAdf: PageText;
}

export interface BuildTreeContext extends Conversion {
	/** That of the whole publish set. */
	structure: Pick<DerivedStructure, "commonPath" | "indexFileByFolder">;
	/** Folder path (relative to the common path) → unique title. */
	folderTitle: ReadonlyMap<string, string>;
	/** The landing note that is written into the configured parent page (F7), if any. */
	rootLanding?: string;
	childrenMacro: ChildrenMacroMode;
}

function withChildrenMacro(file: LocalAdfFile): LocalAdfFile {
	const { content = [] } = file.contents;
	return { ...file, contents: { ...file.contents, content: [...content, childrenMacroNode()] } };
}

/**
 * The page tree of a batch of notes. The root stands for the configured parent page.
 * Every other folder is a page, whose text is that of its landing note.
 */
export function buildTree(notes: readonly MarkdownFile[], context: BuildTreeContext): FolderTreeNode {
	const { childrenMacro, convertFile, folderTitle, rootLanding, structure } = context;
	const folders = new Map<string, FolderTreeNode>();
	const folder = (relPath: string): FolderTreeNode => {
		const known = folders.get(relPath);
		if (known) return known;
		const name = baseName(relPath);
		const file = makeFolderFile(folderTitle.get(relPath) ?? name, context);
		if (relPath !== "" && wantsChildrenMacro(childrenMacro, false, false)) {
			file.contents = { type: "doc", version: 1, content: [childrenMacroNode()] };
		}
		const node: FolderTreeNode = { name, file, children: [] };
		folders.set(relPath, node);
		if (relPath !== "") folder(parentOf(relPath)).children.push(node);
		return node;
	};
	const folderOf = (path: string) => parentOf(relativeTo(structure.commonPath, path));
	const isLanding = ({ absoluteFilePath: path }: MarkdownFile) =>
		path === rootLanding || path === structure.indexFileByFolder.get(folderOf(path));

	const root = folder("");
	for (const note of notes.filter((note) => !isLanding(note))) {
		const { absoluteFilePath: path } = note;
		folder(folderOf(path)).children.push({ name: baseName(path), file: convertFile(note), children: [] });
	}
	for (const note of notes.filter(isLanding)) {
		const node = folder(folderOf(note.absoluteFilePath));
		const isGenerated = note.frontmatter["generated"] === true;
		node.file = convertFile(note);
		if (node !== root && wantsChildrenMacro(childrenMacro, true, isGenerated)) node.file = withChildrenMacro(node.file);
	}
	return root;
}

/** The tree without folder pages: every note directly below the configured parent page. */
export function buildFlatTree(notes: readonly MarkdownFile[], conversion: Conversion): FolderTreeNode {
	return {
		name: "",
		file: makeFolderFile("", conversion),
		children: notes.map((note) => ({ name: note.fileName, file: conversion.convertFile(note), children: [] })),
	};
}

const FOLDER_PAGE_PREFIX = "__folder__/";

/** The made-up path of the page of a folder without a landing note. */
export function folderPagePath(title: string): string {
	return FOLDER_PAGE_PREFIX + title;
}

/** Whether this is the made-up path of a folder page that no note stands behind. */
export function isFolderPagePath(path: string): boolean {
	return path.startsWith(FOLDER_PAGE_PREFIX);
}

/** The path of a note, or the name of a folder page, for a message to the author. */
export function readablePath(path: string): string {
	return isFolderPagePath(path) ? `(folder "${path.slice(FOLDER_PAGE_PREFIX.length)}")` : path;
}

function makeFolderFile(title: string, { folderFileAdf }: Conversion): LocalAdfFile {
	return {
		folderName: title,
		absoluteFilePath: folderPagePath(title),
		fileName: `${title}.md`,
		contents: folderFileAdf,
		pageTitle: title,
		frontmatter: {},
		tags: [],
		pageId: undefined,
		dontChangeParentPageId: false,
		contentType: "page",
		blogPostDate: undefined,
	};
}

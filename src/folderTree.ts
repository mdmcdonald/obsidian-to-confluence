/**
 * Builds the page tree of a batch of notes, with a page for every folder.
 *
 * The library builds its tree from the common path of the notes it is given. A
 * batch is only a part of the publish set, so its common path can be deeper, and
 * folders would go missing. The library also titles a folder page by its bare name,
 * which many folders share. This tree has:
 *
 *   - the deepest folder that holds the whole publish set as its root, in every batch;
 *   - a unique title for every folder page, taken from its landing note or its own
 *     name, and preceded by the parent folder's only when it has to be;
 *   - a README, an index note or a note named like its folder as the folder's page.
 *
 * The notes are converted already, so this needs neither the library nor Obsidian.
 */

import type { LocalAdfFile } from "@markdown-confluence/lib/dist/Publisher.js";
import { groupBy } from "./collections";
import { baseName, commonFolderOf, noteName, parentOf, relativeTo, splitPath } from "./paths";
import type { PublishIndex } from "./publishIndex";
import { hasContent } from "./rootLanding";
import { shortHash } from "./text";
import { MAX_TITLE_LENGTH, titleKey, withTitleSuffix } from "./titleResolution";

type PageText = LocalAdfFile["contents"];

/** What a page says between its creation and its first publish, as the library writes it. */
export const BLANK_PAGE_TEXT = "Page not published yet";

/** A page to publish, with the pages below it. */
export interface FolderTreeNode {
	file: LocalAdfFile;
	children: FolderTreeNode[];
}

// --- Structure derivation ---------------------------------------------------

/** A folder with more than one file that could be its landing page. */
export interface LandingConflict {
	/** Relative to the root, and "" for the root itself. */
	folderRelPath: string;
	/** Every candidate, in priority order. The first one is used, and none while that cannot be read. */
	candidates: string[];
}

/** The folders of the publish set, by their vault paths. */
export interface DerivedStructure {
	/** The deepest folder that holds every note, readable or not. The configured parent page stands for it. */
	root: string;
	/** Every folder below the root, parents first. */
	folders: string[];
	/** Folder → its README, index or eponymous note. That of the root only counts with `publishRootLanding` (F7). */
	landings: Map<string, string>;
	/** Folders where several files qualified as the landing page (F6 reports these). */
	landingConflicts: LandingConflict[];
}

function landingRank(fileName: string, folderName: string): number {
	return ["index", "readme", folderName.toLowerCase()].indexOf(noteName(fileName).toLowerCase());
}

/**
 * Puts the candidates for the landing page of a folder in order of priority. Deterministic (not
 * "first found in vault order"), so a folder's page never changes identity between runs.
 */
export function byLandingPriority(a: string, b: string): number {
	const rank = (path: string) => landingRank(baseName(path), baseName(parentOf(path)));
	return rank(a) - rank(b) || a.localeCompare(b);
}

/** Whether a note with this name can be the landing page of this folder. */
export function isLandingFileName(fileName: string, folderName: string): boolean {
	return landingRank(fileName, folderName) >= 0;
}

/**
 * Derive the folder hierarchy + per-folder landing file from the FULL set of
 * publishable file paths. Computed once over everything so the result is stable
 * regardless of which subset a batch publishes.
 *
 * @param notReadable notes that would be published if they could be read. The page tree starts
 *   where it would with them, and no other note takes the place of a landing note: a slip in one
 *   note must not move the pages of the others, or write another note into the parent page.
 */
export function deriveStructure(
	allFilePaths: readonly string[],
	notReadable: readonly string[] = [],
): DerivedStructure {
	const root = commonFolderOf([...allFilePaths, ...notReadable]);
	const folders = new Set<string>();
	const landings = new Map<string, string>();
	const landingConflicts: LandingConflict[] = [];
	const readable = new Set(allFilePaths);
	for (const [folder, files] of groupBy([...allFilePaths, ...notReadable], parentOf)) {
		if (files.some((path) => readable.has(path))) {
			for (let above = folder; above !== root; above = parentOf(above)) folders.add(above);
		}
		const candidates = files
			.filter((path) => isLandingFileName(baseName(path), baseName(folder)))
			.sort(byLandingPriority);
		if (candidates.length > 0 && readable.has(candidates[0])) landings.set(folder, candidates[0]);
		// The author should pick one, but the result does not depend on it.
		if (candidates.length > 1) landingConflicts.push({ folderRelPath: relativeTo(root, folder), candidates });
	}
	// Folder titles are given in this order.
	const depth = (folder: string) => splitPath(folder).length;
	const parentsFirst = [...folders].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
	return { root, folders: parentsFirst, landings, landingConflicts };
}

// --- Folder title assignment (parent-qualified, collision-safe) -------------

/** Where a folder's final title came from — surfaced in the dry-run report. */
export type FolderTitleOrigin = "landing" | "segment" | "qualified" | "hash";

export interface FolderTitle {
	/** Relative to the root of the publish set. */
	relPath: string;
	title: string;
	origin: FolderTitleOrigin;
}

/**
 * Assign a unique title to every folder.
 *
 * A folder keeps its preferred title (that of its landing note, or its own name)
 * only if no other folder and no file page uses it.
 * Otherwise every folder that shares the title is qualified with its parent's
 * title ("Radar Architecture / Getting started (part 1)"), going further up
 * as needed, with "Name (hash)" as the last resort.
 *
 * All of them are qualified, not all but the first, so which folder gets which
 * title does not depend on their order. The first clash does still retitle the
 * folder that had the plain name. Its page is then a new one, unless a landing
 * note carries the page id, and publishHash moves the unchanged notes to it.
 *
 * The qualifier is the ancestor's preferred title, not its final one, so a
 * parent that was itself qualified does not drag that into every descendant.
 *
 * @param takenTitles the titles of the pages that are not a folder's.
 * @param landingTitle the title that the landing note of a folder gives it, if any.
 */
export function computeFolderTitles(
	{ root, folders }: Pick<DerivedStructure, "root" | "folders">,
	takenTitles: Iterable<string>,
	landingTitle: (folder: string) => string | undefined,
): Map<string, FolderTitle> {
	const preferred = (folder: string) => landingTitle(folder) || baseName(folder);
	const namesakes = groupBy(folders, (folder) => titleKey(preferred(folder)));
	const taken = new Set([...takenTitles].map(titleKey));
	const isFree = (title: string) => !taken.has(titleKey(title));

	const choose = (folder: string, relPath: string): Omit<FolderTitle, "relPath"> => {
		const own = preferred(folder);
		if (namesakes.get(titleKey(own))?.length === 1 && isFree(own)) {
			return { title: own, origin: landingTitle(folder) ? "landing" : "segment" };
		}
		let title = own;
		for (let above = parentOf(folder); above !== root; above = parentOf(above)) {
			title = `${preferred(above)} / ${title}`;
			if (isFree(title) && title.length <= MAX_TITLE_LENGTH) return { title, origin: "qualified" };
		}
		let suffix = ` (${shortHash(relPath)})`;
		while (!isFree(withTitleSuffix(own, suffix))) suffix += "_";
		return { title: withTitleSuffix(own, suffix), origin: "hash" };
	};

	const titles = new Map<string, FolderTitle>();
	for (const folder of folders) {
		const relPath = relativeTo(root, folder);
		const { title, origin } = choose(folder, relPath);
		taken.add(titleKey(title));
		titles.set(folder, { relPath, title, origin });
	}
	return titles;
}

// --- Tree assembly ----------------------------------------------------------

export interface BuildTreeContext {
	/** The text of a folder page without a landing note. */
	folderFileAdf: PageText;
	/** That of the whole publish set. */
	index: Pick<PublishIndex, "root" | "isLanding" | "titleOfFolder">;
}

/**
 * The page tree of a batch of notes. The root stands for the configured parent page.
 * Every other folder is a page, whose text is that of its landing note.
 */
export function buildTree(notes: readonly LocalAdfFile[], { folderFileAdf, index }: BuildTreeContext): FolderTreeNode {
	const folders = new Map<string, FolderTreeNode>();
	const folder = (path: string): FolderTreeNode => {
		const known = folders.get(path);
		if (known) return known;
		const node = { file: makeFolderFile(index.titleOfFolder(path) ?? "", folderFileAdf), children: [] };
		folders.set(path, node);
		if (path !== index.root) folder(parentOf(path)).children.push(node);
		return node;
	};
	const isLanding = ({ absoluteFilePath }: LocalAdfFile) => index.isLanding(absoluteFilePath);

	const root = folder(index.root);
	for (const file of notes.filter((note) => !isLanding(note))) {
		folder(parentOf(file.absoluteFilePath)).children.push({ file, children: [] });
	}
	for (const file of notes.filter(isLanding)) folder(parentOf(file.absoluteFilePath)).file = file;
	return root;
}

/** The macros that the plugin, now or in an earlier version, puts on the page of a folder without a landing note. */
const PAGE_LIST =
	/<ac:structured-macro\b[^>]*\bac:name="(?:pagetree|children)"[^>]*?(?:\/>|(?<!\/)>[^]*?<\/ac:structured-macro>)/g;

/** Whether a page, in storage format, shows no more than the plugin puts on the page of a folder. */
export function isFolderPageText(body: string): boolean {
	return !hasContent(body.replace(PAGE_LIST, "").replace(BLANK_PAGE_TEXT, ""));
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

function makeFolderFile(title: string, contents: PageText): LocalAdfFile {
	return {
		folderName: title,
		absoluteFilePath: folderPagePath(title),
		fileName: `${title}.md`,
		contents,
		pageTitle: title,
		frontmatter: {},
		tags: [],
		pageId: undefined,
		dontChangeParentPageId: false,
		contentType: "page",
		blogPostDate: undefined,
	};
}

/**
 * What a publish has to know about the WHOLE set of notes before it can render
 * one: the title every page gets, which folder pages exist, and how to find a
 * page by file name or by graph id.
 *
 * It is built once per publish, from every publishable note, so the answers do
 * not depend on which batch a note is in. Pure, so the title rules can be tested
 * without a vault.
 */
import SparkMD5 from "spark-md5";
import {
	computeFolderTitles,
	deriveStructure,
	folderPagePath,
	isLandingFileName,
	titlesExcludingLandings,
	type DerivedStructure,
	type FolderTitleOrigin,
	type LandingConflict,
} from "./folderTree";
import { makeDiagnostic, type Diagnostic } from "./diagnostics";
import { baseName, isPathInFolder, relativeTo, splitPath } from "./paths";
import type { ObsidianPluginSettings } from "./settings";
import { stripQuotes } from "./text";
import { resolveTitle, titleKey, withTitleSuffix, type ResolvedTitle } from "./titleResolution";

type Frontmatter = Readonly<Record<string, unknown>>;

/** One publishable note, as read from the vault. */
export interface NoteSource {
	path: string;
	/** File name without its extension. */
	basename: string;
	frontmatter: Frontmatter | undefined;
	/** The note's text without its frontmatter. May be empty when titles never come from headings. */
	body: string;
}

type TitleSettings = Pick<
	ObsidianPluginSettings,
	| "titleSource"
	| "deduplicateTitles"
	| "preserveFolderStructure"
	| "folderTitleSource"
	| "folderDisplayNames"
	| "folderToPublish"
	| "publishRootLanding"
>;

export interface TitleRename {
	filePath: string;
	originalTitle: string;
	renamedTitle: string;
}

export interface FolderTitle {
	relPath: string;
	title: string;
	origin: FolderTitleOrigin;
}

export class PublishIndex {
	/** The folder hierarchy, when folders are published as pages. */
	readonly structure: DerivedStructure | undefined;
	/** The note written into the configured parent page, if any. */
	readonly rootLanding: string | undefined;
	/** Notes whose title was changed to make it unique. */
	readonly renames: readonly TitleRename[];
	/** Problems with titles and folders that no single page's rendering shows. */
	readonly diagnostics: readonly Diagnostic[];

	/** Note path → the title its page is published under. */
	private readonly titles = new Map<string, string>();
	/** Note path → that title before anything was added to make it unique. */
	private readonly plainTitles = new Map<string, string>();
	private readonly folders = new Map<string, FolderTitle>();
	private readonly pathsByStem = new Map<string, string[]>();
	private readonly pathById = new Map<string, string>();

	/**
	 * @param parentPageTitle the configured parent page's title, given only when
	 *   the root landing note may be written into that page.
	 */
	constructor(
		notes: readonly NoteSource[],
		private readonly settings: TitleSettings,
		parentPageTitle?: string,
	) {
		const diagnostics: Diagnostic[] = [];
		this.structure = settings.preserveFolderStructure ? deriveStructure(notes.map((note) => note.path)) : undefined;
		this.rootLanding = parentPageTitle === undefined ? undefined : this.structure?.rootLandingFile;

		const resolved = new Map<string, ResolvedTitle>();
		for (const { path, basename, frontmatter, body } of notes) {
			const own = resolveTitle(basename, frontmatter, body, settings.titleSource);
			resolved.set(path, own);
			this.setTitle(path, own.title, own.title);
		}

		this.renames = this.resolveDuplicates(resolved, diagnostics);
		if (this.structure) this.titleFolders(this.structure, resolved, diagnostics);
		if (this.rootLanding && parentPageTitle !== undefined) {
			this.setTitle(this.rootLanding, parentPageTitle, parentPageTitle);
		}

		for (const [path, { truncated, title }] of resolved) {
			// A landing note whose folder is titled another way never shows this title.
			if (truncated && this.plainTitles.get(path) === title) {
				diagnostics.push(makeDiagnostic("title-truncated", path, title));
			}
		}

		this.indexForLinks(notes);
		this.diagnostics = diagnostics;
	}

	private setTitle(path: string, title: string, plainTitle: string): void {
		this.titles.set(path, title);
		this.plainTitles.set(path, plainTitle);
	}

	/**
	 * Notes that share a title are all given a suffix from their path, rather than
	 * letting one keep the plain title, so a title does not change when an
	 * unrelated note is added. Landing notes are never renamed: their page carries
	 * the folder's title.
	 */
	private resolveDuplicates(notes: ReadonlyMap<string, ResolvedTitle>, diagnostics: Diagnostic[]): TitleRename[] {
		const landings = new Set(this.structure?.indexFileByFolder.values());
		if (this.rootLanding) landings.add(this.rootLanding);
		// A folder titled from its landing note claims that title, so an ordinary
		// note with the same one still has to give way.
		const namesFolder = (path: string, { source }: ResolvedTitle) =>
			this.settings.folderTitleSource === "landing" && path !== this.rootLanding && source !== "filename";

		const byTitle = new Map<string, string[]>();
		for (const [path, resolved] of notes) {
			if (landings.has(path) && !namesFolder(path, resolved)) continue;
			const key = titleKey(this.titles.get(path) as string);
			byTitle.set(key, [...(byTitle.get(key) ?? []), path]);
		}

		const renames: TitleRename[] = [];
		for (const paths of byTitle.values()) {
			if (paths.length < 2) continue;
			for (const path of paths) {
				if (landings.has(path)) continue;
				const title = this.titles.get(path) as string;
				if (this.settings.deduplicateTitles) {
					const renamedTitle = withTitleSuffix(title, ` (${SparkMD5.hash(path).substring(0, 6)})`);
					renames.push({ filePath: path, originalTitle: title, renamedTitle });
					this.titles.set(path, renamedTitle);
				} else {
					const others = paths.filter((other) => other !== path);
					diagnostics.push(makeDiagnostic("title-not-unique", path, title, `also ${others.join(", ")}`));
				}
			}
		}
		return renames;
	}

	private titleFolders(
		structure: DerivedStructure,
		resolved: ReadonlyMap<string, ResolvedTitle>,
		diagnostics: Diagnostic[],
	): void {
		const preferred = (folder: string) =>
			this.preferredFolderTitle(
				relativeTo(this.settings.folderToPublish, `${structure.commonPath}/${folder}`),
				resolved.get(structure.indexFileByFolder.get(folder) ?? ""),
			);
		// A landing note is not a page of its own, so its title does not compete.
		const taken = titlesExcludingLandings(this.titles, structure, this.rootLanding ? [this.rootLanding] : []);
		const { titles, origins } = computeFolderTitles(structure.folders, taken, { preferredTitle: preferred });

		for (const [relPath, title] of titles) {
			this.folders.set(relPath, { relPath, title, origin: origins.get(relPath) ?? "segment" });
			// The landing note IS the folder page, so links to it use the folder's title.
			const landing = structure.indexFileByFolder.get(relPath);
			if (landing) this.setTitle(landing, title, preferred(relPath)?.title ?? baseName(relPath));
		}

		for (const { folderRelPath, candidates } of this.landingConflicts()) {
			diagnostics.push(
				makeDiagnostic("landing-conflict", candidates[0], folderRelPath || "(publish root)", candidates.join(", ")),
			);
		}
	}

	/**
	 * The title a folder page asks for when folders are titled from their landing
	 * notes: that note's title, else a display-name override (by path, then by
	 * name), else nothing, which leaves the folder's own name.
	 *
	 * @param folderPath in the publish folder.
	 */
	private preferredFolderTitle(
		folderPath: string,
		landing: ResolvedTitle | undefined,
	): { title: string; origin: FolderTitleOrigin } | undefined {
		const { folderTitleSource, folderDisplayNames } = this.settings;
		if (folderTitleSource !== "landing") return undefined;
		// A landing note is called index, README or like its folder, so a title that
		// only comes from its file name says nothing about the folder.
		if (landing && landing.source !== "filename") return { title: landing.title, origin: "landing" };
		for (const key of [folderPath, baseName(folderPath)]) {
			const name = folderDisplayNames[key];
			if (typeof name === "string" && name.trim()) return { title: name.trim(), origin: "display-map" };
		}
		return undefined;
	}

	private indexForLinks(notes: readonly NoteSource[]): void {
		const byPath = [...notes].sort((a, b) => (a.path < b.path ? -1 : 1));
		for (const { path, basename, frontmatter } of byPath) {
			const stem = basename.toLowerCase();
			this.pathsByStem.set(stem, [...(this.pathsByStem.get(stem) ?? []), path]);
			const id = frontmatter?.id == null ? "" : stripQuotes(String(frontmatter.id));
			if (id) this.pathById.set(id, path);
		}
	}

	/** The title this note's page is published under, or undefined when it is not published. */
	titleOf(path: string): string | undefined {
		return this.titles.get(path);
	}

	/** That title without the suffix or qualifier that made it unique. */
	plainTitleOf(path: string): string | undefined {
		return this.plainTitles.get(path);
	}

	/** Published notes with this file name (no extension, any case), sorted by path. */
	pathsNamed(stem: string): readonly string[] {
		return this.pathsByStem.get(stem.toLowerCase()) ?? [];
	}

	/** The page of the published note whose frontmatter `id` is this graph id. */
	titleOfId(id: string): string | undefined {
		return this.titles.get(this.pathById.get(id) ?? "");
	}

	folderTitles(): FolderTitle[] {
		return [...this.folders.values()].sort((a, b) => a.relPath.localeCompare(b.relPath));
	}

	/** Folder path (relative to the common root) → its page title. */
	folderTitleMap(): Map<string, string> {
		return new Map([...this.folders].map(([relPath, { title }]) => [relPath, title]));
	}

	/**
	 * The page a vault folder is published as. The common root of the publish set
	 * has no folder page: it is the configured parent page, whose title is only
	 * known when the root landing is written into it.
	 */
	titleOfFolder(vaultPath: string): string | undefined {
		if (!this.structure || !isPathInFolder(vaultPath, this.structure.commonPath)) return undefined;
		const relPath = relativeTo(this.structure.commonPath, vaultPath);
		if (relPath === "") return this.rootLanding && this.titles.get(this.rootLanding);
		return this.folders.get(relPath)?.title;
	}

	/**
	 * The title of the folder page that `path` was the landing note of, when that
	 * folder is still published but has no landing note now. The folder page then
	 * lives on without a note behind it.
	 */
	titleOfFolderWithoutLanding(path: string): string | undefined {
		if (!this.structure || !isPathInFolder(path, this.structure.commonPath)) return undefined;
		const segments = splitPath(relativeTo(this.structure.commonPath, path));
		const fileName = segments.pop() ?? "";
		const folder = segments.join("/");
		if (this.structure.indexFileByFolder.has(folder)) return undefined;
		if (!isLandingFileName(fileName, segments[segments.length - 1] ?? "")) return undefined;
		return this.folders.get(folder)?.title;
	}

	/**
	 * Folders with more than one candidate landing note. The publish root only has
	 * a landing note when the settings ask for one.
	 */
	landingConflicts(): LandingConflict[] {
		const conflicts = this.structure?.landingConflicts ?? [];
		return conflicts.filter(({ folderRelPath }) => folderRelPath !== "" || this.settings.publishRootLanding);
	}

	/**
	 * The folders around a note, outermost first and relative to the common root.
	 */
	private foldersAround(path: string): string[] {
		if (!this.structure) return [];
		const segments = splitPath(relativeTo(this.structure.commonPath, path)).slice(0, -1);
		return segments.map((_, depth) => segments.slice(0, depth + 1).join("/"));
	}

	/** The landing notes of the folders around a note, without the note itself. */
	landingNotesAbove(path: string): string[] {
		const landings = this.foldersAround(path).map((folder) => this.structure?.indexFileByFolder.get(folder));
		return landings.filter((landing) => landing !== undefined && landing !== path) as string[];
	}

	/**
	 * The path of each page above this one, outermost first. When this changes the
	 * page has to be published again, because its parent is a different page. A folder
	 * page with a landing note keeps its page when its title changes, so the note
	 * identifies it; one without is found by title.
	 */
	parentChainOf(path: string): string[] {
		const chain: string[] = [];
		for (const folder of this.foldersAround(path)) {
			const landing = this.structure?.indexFileByFolder.get(folder);
			if (landing !== path) chain.push(landing ?? folderPagePath(this.folders.get(folder)?.title ?? folder));
		}
		return chain;
	}
}

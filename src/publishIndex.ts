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
	type DerivedStructure,
	type FolderTitle,
	type LandingConflict,
} from "./folderTree";
import { groupBy } from "./collections";
import { makeDiagnostic, type Diagnostic } from "./diagnostics";
import { baseName, foldersAbove, noteName, parentOf } from "./paths";
import type { Frontmatter } from "./propertyLists";
import type { ObsidianPluginSettings } from "./settings";
import { stripQuotes } from "./text";
import { resolveTitle, titleKey, withTitleSuffix, type ResolvedTitle } from "./titleResolution";

/** One publishable note, as read from the vault. */
export interface NoteSource {
	path: string;
	frontmatter: Frontmatter | undefined;
	/** The note's text without its frontmatter. May be empty when titles never come from headings. */
	body: string;
}

type TitleSettings = Pick<ObsidianPluginSettings, "folderToPublish" | "titleSource" | "publishRootLanding">;

export interface TitleRename {
	filePath: string;
	originalTitle: string;
	renamedTitle: string;
}

/**
 * The title that a landing note gives its folder. One that only comes from the file
 * name says nothing about the folder, as the note is called index, README or like it.
 */
function titleForFolder(landing: ResolvedTitle | undefined): string | undefined {
	return landing?.source === "filename" ? undefined : landing?.title;
}

function whyNoRootLanding(root: string, folderToPublish: string): string {
	const reason = `there is no README or index note in ${root ? `"${root}"` : "the vault's top folder"}`;
	return root === folderToPublish ? reason : `${reason}, which is the folder that all published notes share`;
}

export class PublishIndex {
	/** The deepest folder that holds every note, readable or not. The configured parent page stands for it. */
	readonly root: string;
	/** The note written into the configured parent page, if any. */
	readonly rootLanding: string | undefined;
	/**
	 * Folders with more than one candidate landing note. The root only has a landing
	 * note when the settings ask for one.
	 */
	readonly landingConflicts: readonly LandingConflict[];
	/** Notes whose title was changed to make it unique. */
	readonly renames: readonly TitleRename[];
	/** Problems with titles and folders that no single page's rendering shows. */
	readonly diagnostics: readonly Diagnostic[];

	/** Note path → the title its page is published under. */
	private readonly titles = new Map<string, string>();
	/** Note path → that title before anything was added to make it unique. */
	private readonly plainTitles = new Map<string, string>();
	/** Folder → the note that is its page. The root has one when that is written into the parent page. */
	private readonly landings: ReadonlyMap<string, string>;
	/** Every folder that is published as a page. */
	private readonly folders: ReadonlyMap<string, FolderTitle>;
	private readonly pathsByStem: ReadonlyMap<string, string[]>;
	private readonly pathsById: ReadonlyMap<string, string[]>;

	/**
	 * @param parentPageTitle the configured parent page's title, given only when
	 *   the root landing note may be written into that page.
	 * @param notReadable see deriveStructure.
	 */
	constructor(
		notes: readonly NoteSource[],
		settings: TitleSettings,
		parentPageTitle?: string,
		notReadable: readonly string[] = [],
	) {
		const structure = deriveStructure(
			notes.map(({ path }) => path),
			notReadable,
		);
		const { root, landings } = structure;
		const canBeRootLanding = (path: string) =>
			parentOf(path) === root && isLandingFileName(baseName(path), baseName(root));
		const lacksRootLanding =
			settings.publishRootLanding && notes.length > 0 && !landings.has(root) && !notReadable.some(canBeRootLanding);
		if (parentPageTitle === undefined) landings.delete(root);
		this.root = root;
		this.landings = landings;
		this.rootLanding = landings.get(root);
		this.landingConflicts = structure.landingConflicts.filter(
			({ folderRelPath }) => folderRelPath !== "" || settings.publishRootLanding,
		);

		const resolved = new Map<string, ResolvedTitle>();
		for (const { path, frontmatter, body } of notes) {
			const own = resolveTitle(noteName(path), frontmatter, body, settings.titleSource);
			resolved.set(path, own);
			this.setTitle(path, own.title, own.title);
		}
		this.renames = this.resolveDuplicates(resolved);
		this.folders = this.titleFolders(structure, resolved);
		if (this.rootLanding && parentPageTitle !== undefined) {
			this.setTitle(this.rootLanding, parentPageTitle, parentPageTitle);
		}

		this.diagnostics = [
			...this.landingConflicts.map(({ folderRelPath, candidates }) =>
				makeDiagnostic("landing-conflict", candidates[0], folderRelPath || "(publish root)", candidates.join(", ")),
			),
			...[...resolved]
				// The root landing note can have the title of the parent page instead.
				.filter(([path, { truncated, title }]) => truncated && this.plainTitles.get(path) === title)
				.map(([path, { title }]) => makeDiagnostic("title-truncated", path, title)),
			...(lacksRootLanding
				? [makeDiagnostic("root-landing-refused", "(publish root)", whyNoRootLanding(root, settings.folderToPublish))]
				: []),
		];

		const byPath = [...notes].sort((a, b) => (a.path < b.path ? -1 : 1));
		const pathsBy = (keyOf: (note: NoteSource) => string) =>
			new Map([...groupBy(byPath, keyOf)].map(([key, group]) => [key, group.map(({ path }) => path)]));
		this.pathsByStem = pathsBy(({ path }) => noteName(path).toLowerCase());
		const pathsById = pathsBy(({ frontmatter }) => stripQuotes(String(frontmatter?.id ?? "")));
		pathsById.delete(""); // notes without an id
		this.pathsById = pathsById;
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
	private resolveDuplicates(notes: ReadonlyMap<string, ResolvedTitle>): TitleRename[] {
		// A folder titled from its landing note claims that title, so an ordinary
		// note with the same one still has to give way.
		const claimants = [...notes].filter(
			([path, { source }]) => !this.isLanding(path) || (path !== this.rootLanding && source !== "filename"),
		);
		const renames: TitleRename[] = [];
		for (const namesakes of groupBy(claimants, ([, { title }]) => titleKey(title)).values()) {
			if (namesakes.length < 2) continue;
			for (const [path, { title }] of namesakes) {
				if (this.isLanding(path)) continue;
				// Not shortHash, because pages have been published under these titles.
				const renamedTitle = withTitleSuffix(title, ` (${SparkMD5.hash(path).substring(0, 6)})`);
				renames.push({ filePath: path, originalTitle: title, renamedTitle });
				this.titles.set(path, renamedTitle);
			}
		}
		return renames;
	}

	/** Give every folder a title, and its landing note the same one. */
	private titleFolders(
		structure: DerivedStructure,
		resolved: ReadonlyMap<string, ResolvedTitle>,
	): Map<string, FolderTitle> {
		const landingTitle = (folder: string) => titleForFolder(resolved.get(this.landings.get(folder) ?? ""));
		// A landing note is not a page of its own but that of its folder, or the parent page. If
		// its title counted as taken, every folder with a title from its landing note would
		// clash with itself.
		const taken = [...this.titles].filter(([path]) => !this.isLanding(path)).map(([, title]) => title);
		const folders = computeFolderTitles(structure, taken, landingTitle);
		for (const [folder, { title }] of folders) {
			const landing = this.landings.get(folder);
			if (landing) this.setTitle(landing, title, landingTitle(folder) ?? baseName(folder));
		}
		return folders;
	}

	/** Whether this note is the page of its folder. */
	isLanding(path: string): boolean {
		return this.landings.get(parentOf(path)) === path;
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

	/** Published notes whose frontmatter `id` this is. */
	pathsWithId(id: string): readonly string[] {
		return this.pathsById.get(id) ?? [];
	}

	folderTitles(): FolderTitle[] {
		return [...this.folders.values()].sort((a, b) => a.relPath.localeCompare(b.relPath));
	}

	/**
	 * The page a vault folder is published as. The root has no folder page: it is
	 * the configured parent page, whose title is only known when the root landing
	 * is written into it.
	 */
	titleOfFolder(folder: string): string | undefined {
		if (folder === this.root) return this.rootLanding && this.titles.get(this.rootLanding);
		return this.folders.get(folder)?.title;
	}

	/**
	 * The made-up path of the folder page that `path` was the landing note of, when
	 * that folder is still published but has no landing note now. The folder page
	 * then lives on without a note behind it.
	 */
	folderPageAfter(path: string): string | undefined {
		const folder = parentOf(path);
		if (this.landings.has(folder) || !isLandingFileName(baseName(path), baseName(folder))) return undefined;
		if (this.titles.has(path)) return undefined; // the second candidate has a page of its own
		return this.folderPageOf(folder);
	}

	/** The made-up path of a folder's page, for a folder without a landing note. */
	private folderPageOf(folder: string): string | undefined {
		const title = this.folders.get(folder)?.title;
		return title === undefined ? undefined : folderPagePath(title);
	}

	/** The folder pages above a note, outermost first. */
	private foldersAround(path: string): string[] {
		return foldersAbove(path).filter((folder) => this.folders.has(folder));
	}

	/** The landing notes of the folders around a note, without the note itself. */
	landingNotesAbove(path: string): string[] {
		return this.foldersAround(path)
			.flatMap((folder) => this.landings.get(folder) ?? [])
			.filter((landing) => landing !== path);
	}

	/**
	 * The path of each page above this one, outermost first. When this changes the
	 * page has to be published again, because its parent is a different page. A folder
	 * page with a landing note keeps its page when its title changes, so the note
	 * identifies it; one without is found by title.
	 */
	parentChainOf(path: string): string[] {
		return this.foldersAround(path)
			.flatMap((folder) => this.landings.get(folder) ?? this.folderPageOf(folder) ?? [])
			.filter((page) => page !== path);
	}
}

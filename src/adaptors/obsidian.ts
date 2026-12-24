import { Vault, MetadataCache, App, TFile, getFrontMatterInfo, parseYaml } from "obsidian";
import {
	BinaryFile,
	FilesToUpload,
	LoaderAdaptor,
	MarkdownFile,
	ConfluencePageConfig,
	convertMDtoADF,
} from "@markdown-confluence/lib";
import { folderFile } from "@markdown-confluence/lib/dist/FolderFile.js";
import type { LocalAdfFile } from "@markdown-confluence/lib/dist/Publisher.js";
import { lookup } from "mime-types";
import SparkMD5 from "spark-md5";
import { convertAdfToStorageFormat } from "../AdfToStorageFormat";
import type { AttachmentRequest } from "../attachments";
import {
	buildFlatTree,
	buildTree,
	commonFolderOf,
	isPathInFolder,
	relativeTo,
	splitPath,
	type FolderTreeNode,
	type LandingConflict,
} from "../folderTree";
import { makeDiagnostic, type LinkDiagnostic } from "../linkDiagnostics";
import { LinkResolver, type VaultLinks } from "../linkResolver";
import { isImage, type ReportLink } from "../linkSyntax";
import { Relationships } from "../metadataPanel";
import { preprocessMarkdown } from "../obsidianPreprocess";
import { completePage, NoteNotConverted } from "../parsedPage";
import {
	compileExcludes,
	excludeFileFormat,
	matchesExclusion,
	parseExcludeFile,
	publishStatus,
	type ExcludePredicate,
	type PublishScope,
	type PublishStatus,
} from "../publishFilter";
import { publishHash } from "../publishHash";
import { PublishIndex, type FolderTitle, type NoteSource, type TitleRename } from "../publishIndex";
import { encodeBlock, METADATA_LANGUAGE } from "../sentinels";
import { DEFAULT_SETTINGS, type ObsidianPluginSettings } from "../settings";
import { derivePageLabels, parseLabelAllowlist } from "../taxonomyLabels";
import { errorText, excerpt, noteBody } from "../text";
import { consumeFirstHeading } from "../titleResolution";

type Frontmatter = Readonly<Record<string, unknown>>;

/** One note turned into what the library publishes, and what was learnt on the way. */
interface RenderedPage {
	file: MarkdownFile;
	diagnostics: LinkDiagnostic[];
	/** Files that must be attached to the page before its content is published. */
	attachments: AttachmentRequest[];
	/** Vault paths. The library uploads these. */
	images: string[];
	/** The labels the plugin derived for the page, which make up its owned label set. */
	labels: string[];
	/** Labels the vocabulary rejected. */
	droppedLabels: string[];
}

/** A note with nothing in it but what identifies its page. */
function withoutContent(file: MarkdownFile): MarkdownFile {
	const { "connie-title": title, "connie-page-id": pageId } = file.frontmatter;
	return { ...file, contents: "", frontmatter: { "connie-title": title, "connie-page-id": pageId } };
}

function countBy(values: Iterable<string>): Map<string, number> {
	const counts = new Map<string, number>();
	for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
	return counts;
}

export default class ObsidianAdaptor implements LoaderAdaptor {
	/** If set, getMarkdownFilesToUpload restricts to paths in this set. */
	batchFilter: Set<string> | undefined;
	/** Which exclusion setting could not be used in full, if there is one, and why. */
	exclusionProblem: { setting: string; reason: string } | undefined;
	/** Compiled exclusion predicate, rebuilt by loadExclusionRules(). */
	private excludes: ExcludePredicate = () => false;
	/** Notes whose frontmatter is not valid YAML (see findUnreadableNotes). */
	private unreadable: Set<string> = new Set();
	/**
	 * Notes whose `connie-page-id` is a page on another Confluence. The id is
	 * ignored until this publish has found or made the page on this one.
	 */
	readonly foreignPageIds: Set<string> = new Set();
	/**
	 * Notes that `convert` failed on in this publish. One that is the page of a
	 * folder still gives the notes below it their place.
	 */
	readonly notConverted: Set<string> = new Set();
	/** Vocabulary allowlist for labels; empty means "no vocabulary configured". */
	private labelAllowlist: Set<string> = new Set();
	/** Titles, folders and link targets of the whole publish set (see computePublishContext). */
	private index = new PublishIndex([], DEFAULT_SETTINGS);
	private relationships = new Relationships(this.index);
	/** Problems with the run as a whole, or that the publisher found. */
	private runDiagnostics: LinkDiagnostic[] = [];
	/** The latest rendering of each page in this run. */
	private pages: Map<string, RenderedPage> = new Map();
	private readonly vaultLinks: VaultLinks = {
		targetOf: (linkpath, sourcePath) => this.metadataCache.getFirstLinkpathDest(linkpath, sourcePath)?.path,
		kindOf: (path) => {
			if (path === "") return "folder"; // the vault itself
			const file = this.vault.getAbstractFileByPath(path);
			if (!file) return undefined;
			return file instanceof TFile ? "file" : "folder";
		},
		isHeldBack: (path) => ["opted-out", "excluded"].includes(this.publishStatus(path)),
		headingsOf: (path) => {
			const cache = this.metadataCache.getCache(path);
			return cache ? (cache.headings ?? []).map(({ heading }) => heading) : undefined;
		},
	};

	/** @param settings as returned by `runSettings`. */
	constructor(
		private readonly vault: Vault,
		private readonly metadataCache: MetadataCache,
		readonly settings: ObsidianPluginSettings,
		private readonly app: App,
	) {}

	// -- publish set ---------------------------------------------------------

	private get scope(): PublishScope {
		return {
			folderToPublish: this.settings.folderToPublish,
			excludes: this.excludes,
			reportPath: this.settings.dryRunReportPath,
			unreadable: this.unreadable,
		};
	}

	/** Whether a vault file is published, and if not, why. */
	publishStatus(path: string): PublishStatus {
		return publishStatus(path, this.metadataCache.getCache(path), this.scope);
	}

	/**
	 * Whether publishing this note takes `connie-publish: true`, because it is
	 * outside the publish folder or an exclusion pattern matches it.
	 */
	needsOptIn(path: string): boolean {
		return !isPathInFolder(path, this.scope.folderToPublish) || matchesExclusion(path, this.scope);
	}

	/** Every note with one of these statuses. */
	notesWithStatus(...statuses: PublishStatus[]): string[] {
		return this.vault
			.getMarkdownFiles()
			.map((file) => file.path)
			.filter((path) => statuses.includes(this.publishStatus(path)));
	}

	getAllPublishableFilePaths(): string[] {
		return this.notesWithStatus("published");
	}

	/** Whether the vault still has this file. */
	exists(path: string): boolean {
		return this.vault.getAbstractFileByPath(path) instanceof TFile;
	}

	private frontmatterOf(path: string): Frontmatter | undefined {
		return this.metadataCache.getCache(path)?.frontmatter;
	}

	/** The Confluence page id a note carries in its frontmatter. */
	pageIdOf(path: string): string | undefined {
		if (this.foreignPageIds.has(path)) return undefined;
		const id = this.frontmatterOf(path)?.["connie-page-id"];
		return id == null || id === "" ? undefined : String(id);
	}

	/** The title a note is published under, or undefined when it is not published. */
	titleOf(path: string): string | undefined {
		return this.index.titleOf(path);
	}

	/** See PublishIndex.titleOfFolderWithoutLanding. */
	titleOfFolderWithoutLanding(path: string): string | undefined {
		return this.index.titleOfFolderWithoutLanding(path);
	}

	/**
	 * Read the exclusion patterns and compile them. When some cannot be used,
	 * `exclusionProblem` says why: the notes they were meant to hold back then look
	 * publishable.
	 */
	async loadExclusionRules(): Promise<void> {
		const patterns = [...this.settings.excludeGlobs];
		const listPath = this.settings.excludeListFile;
		this.exclusionProblem = undefined;
		if (listPath) {
			try {
				patterns.push(...parseExcludeFile(await this.readSettingsFile(listPath), excludeFileFormat(listPath)));
			} catch (e) {
				this.exclusionProblem = { setting: `Exclusion list file ${listPath}`, reason: errorText(e) };
			}
		}
		const { excludes, invalid } = compileExcludes(patterns);
		this.excludes = excludes;
		if (invalid.length > 0) {
			this.exclusionProblem ??= { setting: "Exclusion patterns", reason: `${invalid.join(", ")} cannot be read` };
		}
	}

	/**
	 * Read the configured label vocabulary file (if any). When it cannot be read,
	 * labels are published unfiltered: an empty vocabulary would strip every label
	 * the plugin has applied so far.
	 */
	private async loadLabelAllowlist(): Promise<void> {
		this.labelAllowlist = new Set();
		const path = this.settings.labelAllowlistFile;
		if (!path) return;
		try {
			this.labelAllowlist = parseLabelAllowlist(await this.readSettingsFile(path));
			if (this.labelAllowlist.size === 0) throw new Error("it lists no terms. Write them as a YAML list");
		} catch (e) {
			this.recordDiagnostic(makeDiagnostic("setting-unusable", "(settings)", `Label vocabulary ${path}`, errorText(e)));
		}
	}

	private async readSettingsFile(path: string): Promise<string> {
		const file = this.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) throw new Error("it does not exist in the vault");
		return this.vault.cachedRead(file);
	}

	/**
	 * Find the notes whose frontmatter is not valid YAML. Obsidian then reports none
	 * at all, so an author's `connie-publish: false` would go unseen, and writing the
	 * page id into the note fails.
	 */
	private async findUnreadableNotes(): Promise<void> {
		this.unreadable = new Set();
		for (const file of this.vault.getMarkdownFiles()) {
			const cache = this.metadataCache.getCache(file.path);
			if (cache?.frontmatter || cache?.sections?.[0]?.type !== "yaml") continue;
			try {
				parseYaml(getFrontMatterInfo(await this.vault.cachedRead(file)).frontmatter);
			} catch (error) {
				this.unreadable.add(file.path);
				if (!isPathInFolder(file.path, this.settings.folderToPublish)) continue;
				this.recordDiagnostic(makeDiagnostic("properties-unreadable", file.path, errorText(error)));
			}
		}
	}

	// -- publish context -----------------------------------------------------

	/**
	 * Work out the title of every page, the folder pages and where links lead, over
	 * every publishable note. A single note needs this too, because it can link to
	 * any other. Must run before a publish or a dry run.
	 *
	 * @param parentPageTitle the configured parent page's title, given only when
	 *   the root landing note may be written into that page (F7).
	 * @returns the vault path of every note in the publish set.
	 */
	async computePublishContext(parentPageTitle?: string): Promise<string[]> {
		this.runDiagnostics = [];
		this.pages.clear();
		await this.loadExclusionRules();
		if (this.exclusionProblem) {
			const { setting, reason } = this.exclusionProblem;
			this.recordDiagnostic(makeDiagnostic("setting-unusable", "(settings)", setting, reason));
		}
		await this.loadLabelAllowlist();
		await this.findUnreadableNotes();

		const paths = this.getAllPublishableFilePaths();
		const notes: NoteSource[] = [];
		for (const path of paths) {
			const file = this.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) continue;
			// Titles from file names need no reading, which matters in a large vault.
			const body = this.settings.titleSource === "filename" ? "" : noteBody(await this.vault.cachedRead(file));
			notes.push({ path, basename: file.basename, frontmatter: this.frontmatterOf(path), body });
		}
		this.index = new PublishIndex(notes, this.settings, parentPageTitle);
		this.runDiagnostics.push(...this.index.diagnostics);
		if (this.settings.publishRootLanding && paths.length > 0 && !this.rootLandingCandidate) {
			this.recordDiagnostic(makeDiagnostic("root-landing-refused", "(publish root)", this.whyNoRootLanding(paths)));
		}
		this.relationships = new Relationships(this.index);
		for (const { path, frontmatter } of notes) {
			this.relationships.addNote(path, frontmatter, this.linksOn(path));
		}
		return paths;
	}

	private linksOn(path: string): LinkResolver {
		return new LinkResolver(path, this.index, this.vaultLinks, this.settings);
	}

	/** The note written into the configured parent page in this run, if any. */
	get rootLanding(): string | undefined {
		return this.index.rootLanding;
	}

	/** The note that is the landing page of the whole publish folder, if there is one. */
	get rootLandingCandidate(): string | undefined {
		return this.index.structure?.rootLandingFile;
	}

	private whyNoRootLanding(paths: string[]): string {
		const root = commonFolderOf(paths);
		const reason = `there is no README or index note in ${root ? `"${root}"` : "the vault's top folder"}`;
		if (root === this.settings.folderToPublish) return reason;
		return `${reason}, which is the folder that all published notes share`;
	}

	getTitleRenames(): TitleRename[] {
		return [...this.index.renames];
	}

	getLandingConflicts(): LandingConflict[] {
		return this.index.landingConflicts();
	}

	getFolderTitles(): FolderTitle[] {
		return this.index.folderTitles();
	}

	/** What the exclusion rules held back or were overruled on, for the dry run. */
	getExclusions(): { excluded: number; optedOut: number; overruled: string[] } {
		const inFolder = (path: string) => isPathInFolder(path, this.scope.folderToPublish);
		return {
			excluded: this.notesWithStatus("excluded").length,
			optedOut: this.notesWithStatus("opted-out").filter(inFolder).length,
			overruled: this.getAllPublishableFilePaths().filter((path) => matchesExclusion(path, this.scope)),
		};
	}

	getDiagnostics(): LinkDiagnostic[] {
		return [...this.runDiagnostics, ...[...this.pages.values()].flatMap((page) => page.diagnostics)];
	}

	/** Attachments the given page must upload before its content is published. */
	getAttachmentsFor(sourcePath: string): AttachmentRequest[] {
		return this.pages.get(sourcePath)?.attachments ?? [];
	}

	/** The labels this run derived for a page — the plugin's owned label set. */
	getLabelsFor(sourcePath: string): string[] {
		return this.pages.get(sourcePath)?.labels ?? [];
	}

	/** Label → number of pages that carry it. */
	getAllDerivedLabels(): Map<string, number> {
		return countBy([...this.pages.values()].flatMap((page) => page.labels));
	}

	/** Label the vocabulary rejected → number of pages that asked for it. */
	getDroppedLabelCounts(): Map<string, number> {
		return countBy([...this.pages.values()].flatMap((page) => page.droppedLabels));
	}

	/**
	 * Record a problem that does not come from rendering a page. The publisher can
	 * meet the same one in every batch, and once is enough.
	 */
	recordDiagnostic(diagnostic: LinkDiagnostic): void {
		const key = JSON.stringify(diagnostic);
		if (!this.runDiagnostics.some((known) => JSON.stringify(known) === key)) this.runDiagnostics.push(diagnostic);
	}

	/**
	 * Build the page tree for a batch of files (see folderTree.ts). Used by
	 * StructuredPublisher in place of the library's createFolderStructure, whose
	 * hierarchy depends on the batch.
	 */
	async buildLocalAdfTree(markdownFiles: MarkdownFile[]): Promise<FolderTreeNode> {
		const { structure, rootLanding } = this.index;
		const conversion = {
			folderFileAdf: folderFile,
			convertFile: (file: MarkdownFile) =>
				this.convert(this.notConverted.has(file.absoluteFilePath) ? withoutContent(file) : file),
		};
		if (!structure) return buildFlatTree(markdownFiles, conversion);

		// The page of a folder is that of its landing note. Load the landing notes
		// this batch leaves out as well, or their folders would look as if they had
		// none. The publisher decides whether their content is written.
		const have = new Set(markdownFiles.map((f) => f.absoluteFilePath));
		const touched = new Set<string>();
		for (const f of markdownFiles) {
			const segs = splitPath(relativeTo(structure.commonPath, f.absoluteFilePath)).slice(0, -1);
			for (let i = 1; i <= segs.length; i++) touched.add(segs.slice(0, i).join("/"));
		}
		const extra: MarkdownFile[] = [];
		for (const folderRel of touched) {
			const landing = structure.indexFileByFolder.get(folderRel);
			if (landing && !have.has(landing)) {
				try {
					extra.push(await this.loadMarkdownFile(landing));
				} catch (e) {
					console.warn(`[Confluence] Could not load folder landing file ${landing}:`, e);
				}
			}
		}
		const allFiles = extra.length ? [...markdownFiles, ...extra] : markdownFiles;

		return buildTree(allFiles, {
			commonPath: structure.commonPath,
			folderTitle: this.index.folderTitleMap(),
			indexFileByFolder: structure.indexFileByFolder,
			...conversion,
			childrenMacro: this.settings.childrenMacro,
			...(rootLanding ? { rootLandingFile: rootLanding, rootPageTitle: this.index.titleOf(rootLanding) } : {}),
		});
	}

	/** Parse a rendered note, and report text that the library lost on the way. */
	private convert(file: MarkdownFile): LocalAdfFile {
		const path = file.absoluteFilePath;
		try {
			const page = convertMDtoADF(file, this.settings);
			// The library puts an error where the value of an invalid property should be.
			const invalid = Object.values(page).find((value: unknown) => value instanceof Error);
			if (invalid) throw invalid;
			// StructuredPublisher moves pages itself, so an update need not name a parent.
			page.dontChangeParentPageId = true;
			for (const text of completePage(page.contents, file.contents, this.settings.confluenceBaseUrl)) {
				this.recordDiagnostic(makeDiagnostic("content-dropped", path, excerpt(text)));
			}
			return page;
		} catch (error) {
			throw new NoteNotConverted(path, error);
		}
	}

	/** Do everything to a note that comes before its upload, to find what is wrong with it. */
	async checkNote(path: string): Promise<void> {
		convertAdfToStorageFormat(this.convert(await this.loadMarkdownFile(path)).contents);
	}

	// -- hashing / loading ---------------------------------------------------

	/** The fingerprint skip-unchanged compares (see publishHash.ts). */
	async computePublishHash(path: string): Promise<string> {
		const { file, attachments, images } = await this.renderPage(path);
		return publishHash(
			{
				title: file.pageTitle,
				contents: file.contents,
				frontmatter: file.frontmatter,
				parents: this.index.parentChainOf(path),
				files: await this.hashFiles([...attachments.map(({ vaultPath }) => vaultPath), ...images]),
			},
			this.settings,
		);
	}

	/** Path and content hash of each file, in stable order. */
	private async hashFiles(paths: string[]): Promise<string[]> {
		const hashes = paths.map(async (path) => {
			try {
				const binary = await this.readAttachment(path);
				if (binary) return `${path}:${new SparkMD5.ArrayBuffer().append(binary.contents).end()}`;
			} catch {
				// Reported when the publisher tries to upload it.
			}
			return `${path}:unreadable`;
		});
		return (await Promise.all(hashes)).sort();
	}

	async getMarkdownFilesToUpload(): Promise<FilesToUpload> {
		const filesToUpload: MarkdownFile[] = [];
		for (const path of this.batchFilter ?? this.getAllPublishableFilePaths()) {
			if (this.publishStatus(path) === "published") filesToUpload.push(await this.loadMarkdownFile(path));
		}
		return filesToUpload;
	}

	async loadMarkdownFile(path: string): Promise<MarkdownFile> {
		return (await this.renderPage(path)).file;
	}

	/** Turn a note into the Markdown the library can parse. The note itself is not changed. */
	private async renderPage(path: string): Promise<RenderedPage> {
		const file = this.vault.getAbstractFileByPath(path);
		const title = this.index.titleOf(path);
		const plainTitle = this.index.plainTitleOf(path);
		if (!(file instanceof TFile) || title === undefined || plainTitle === undefined) {
			throw new Error(`${path} is not in the publish set.`);
		}
		const frontmatter = this.frontmatterOf(path) ?? {};
		const links = this.linksOn(path);
		const diagnostics: LinkDiagnostic[] = [];
		const report: ReportLink = (kind, target, detail) =>
			void diagnostics.push(makeDiagnostic(kind, path, target, detail));

		// Drop the note's own first heading when it only repeats the page title (F1).
		let contents = consumeFirstHeading(
			noteBody(await this.vault.cachedRead(file)),
			plainTitle,
			this.settings.consumeFirstHeading,
		);
		contents = preprocessMarkdown(contents, links, report);

		if (this.settings.showMetadataPanel) {
			const fields = this.relationships.panelFor(path, frontmatter, links, report);
			if (fields.length > 0) contents = `${encodeBlock(METADATA_LANGUAGE, fields)}\n\n${contents}`;
		}
		// The library removes a frontmatter block, and would take a horizontal rule
		// at the start of the text for one. Give it an empty block to remove.
		if (/^\s*---\n/.test(contents)) contents = `---\n\n---\n${contents}`;

		const { labels, dropped } = derivePageLabels(frontmatter, this.settings, this.labelAllowlist);
		const page: RenderedPage = {
			file: {
				pageTitle: title,
				folderName: file.parent?.name || "",
				absoluteFilePath: path,
				fileName: file.name,
				contents,
				// The library reads the title from connie-title before anything else,
				// and publishes whatever is in `tags` as labels.
				frontmatter: {
					...frontmatter,
					"connie-title": title,
					"connie-page-id": this.pageIdOf(path),
					tags: labels,
				},
			},
			diagnostics,
			attachments: links.attachments,
			images: [...links.images],
			labels,
			droppedLabels: dropped,
		};
		this.pages.set(path, page);
		return page;
	}

	async readBinary(path: string, referencedFromFilePath: string): Promise<BinaryFile | false> {
		const testing = this.metadataCache.getFirstLinkpathDest(path, referencedFromFilePath);
		if (testing) {
			if (!isImage(testing.path)) {
				return false;
			}
			const files = await this.vault.readBinary(testing);
			const mimeType = lookup(testing.extension) || "application/octet-stream";
			return {
				contents: files,
				filePath: testing.path,
				filename: testing.name,
				mimeType: mimeType,
			};
		}

		return false;
	}

	/**
	 * Read an arbitrary vault file for attachment upload (F4c). Unlike
	 * `readBinary` this is NOT restricted to images and never feeds the
	 * library's image pipeline — the library measures every buffer it uploads
	 * with `image-size`, which throws on a script or a notebook.
	 */
	async readAttachment(vaultPath: string): Promise<BinaryFile | false> {
		const file = this.vault.getAbstractFileByPath(vaultPath);
		if (!(file instanceof TFile)) return false;
		const contents = await this.vault.readBinary(file);
		return {
			contents,
			filePath: file.path,
			filename: file.name,
			mimeType: lookup(file.extension) || "application/octet-stream",
		};
	}

	/**
	 * Called by the library to write back what it learnt about a page. Only the
	 * page id is stored. The library also passes `publish: true` for every note it
	 * publishes, which would turn the note into a permanent opt-in that no
	 * exclusion pattern can reach, and `publish: false` when a page has gone from
	 * Confluence, which would silently unpublish the note.
	 */
	async updateMarkdownValues(
		absoluteFilePath: string,
		values: Partial<ConfluencePageConfig.ConfluencePerPageAllValues>,
	): Promise<void> {
		if (!("pageId" in values) || this.pageIdOf(absoluteFilePath) === values.pageId) return;
		await this.writePageSettings(absoluteFilePath, { pageId: values.pageId });
		this.foreignPageIds.delete(absoluteFilePath);
	}

	/** Write per-page settings the author chose into the note's frontmatter. */
	async writePageSettings(
		path: string,
		values: Partial<ConfluencePageConfig.ConfluencePerPageAllValues>,
	): Promise<void> {
		const file = this.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return;
		await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
			for (const [property, value] of Object.entries(values)) {
				const { key } = ConfluencePageConfig.conniePerPageConfig[property as keyof typeof values];
				if (value === undefined) delete frontmatter[key];
				else frontmatter[key] = value;
			}
		});
	}
}

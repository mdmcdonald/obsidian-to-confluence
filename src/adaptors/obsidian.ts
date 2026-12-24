import { Vault, MetadataCache, App, TFile, getFrontMatterInfo, parseYaml } from "obsidian";
import { BinaryFile, LoaderAdaptor, MarkdownFile, convertMDtoADF } from "@markdown-confluence/lib";
import { folderFile } from "@markdown-confluence/lib/dist/FolderFile.js";
import type { LocalAdfFile } from "@markdown-confluence/lib/dist/Publisher.js";
import { lookup } from "mime-types";
import SparkMD5 from "spark-md5";
import { convertAdfToStorageFormat } from "../AdfToStorageFormat";
import type { AttachmentRequest } from "../attachments";
import { buildTree, type FolderTreeNode } from "../folderTree";
import { makeDiagnostic, type Diagnostic } from "../diagnostics";
import { librarySettings } from "../librarySettings";
import { LinkResolver, type VaultLinks } from "../linkResolver";
import { isImage, type ReportLink } from "../linkSyntax";
import { MetadataPanels } from "../metadataPanel";
import { preprocessMarkdown } from "../obsidianPreprocess";
import { completePage } from "../parsedPage";
import { baseName, commonFolderOf, isPathInFolder, parentOf } from "../paths";
import {
	compileExcludes,
	excludeFileFormat,
	matchesExclusion,
	NOT_PUBLISHED_REASON,
	parseExcludeFile,
	publishStatus,
	type ExcludePredicate,
	type PublishScope,
	type PublishStatus,
} from "../publishFilter";
import { parsePropertyLines } from "../propertyLists";
import { publishHash } from "../publishHash";
import { PublishIndex, type NoteSource } from "../publishIndex";
import { encodeBlock, METADATA_LANGUAGE } from "../sentinels";
import { DEFAULT_SETTINGS, type ObsidianPluginSettings } from "../settings";
import { derivePageLabels, vocabularyOf } from "../taxonomyLabels";
import { errorText, excerpt, noteBody } from "../text";
import { removeRepeatedHeading } from "../titleResolution";

type Frontmatter = Readonly<Record<string, unknown>>;

/** One note turned into what the library publishes, and what was learnt on the way. */
interface RenderedPage {
	file: MarkdownFile;
	diagnostics: Diagnostic[];
	/** Files that must be attached to the page before its content is published. */
	attachments: AttachmentRequest[];
	/** Vault paths. The library uploads these. */
	images: string[];
	/** The labels the plugin derived for the page, which make up its owned label set. */
	labels: string[];
	/** Labels the vocabulary rejected. */
	droppedLabels: string[];
	/** The fingerprint of this rendering (see publishHash.ts), unless it is only to be checked. */
	hash?: string;
}

function countBy(values: Iterable<string>): Map<string, number> {
	const counts = new Map<string, number>();
	for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
	return counts;
}

/** As `parseYaml`, but with an error of one line. Obsidian's goes on with the text around the mistake. */
function readYaml(text: string): unknown {
	try {
		return parseYaml(text);
	} catch (error) {
		throw new Error(errorText(error).split("\n")[0].replace(/:$/, ""));
	}
}

/** The notes of a batch as a page tree (see folderTree.ts). */
export interface BatchTree {
	tree: FolderTreeNode;
	/** The notes of the batch that are still to be published. The author may have changed some meanwhile. */
	inBatch: ReadonlySet<string>;
	/** Note → why it cannot be read or converted. The landing note of a folder is in the tree all the same, without its text. */
	notConverted: ReadonlyMap<string, string>;
}

/** The part of the library's interface that its page writer uses. */
type NoteLoader = Pick<LoaderAdaptor, "readBinary">;

export default class ObsidianAdaptor implements NoteLoader {
	/** Which exclusion setting could not be used in full, if there is one, and why. */
	exclusionProblem: { setting: string; reason: string } | undefined;
	/** Compiled exclusion predicate, rebuilt by loadExclusionRules(). */
	private excludes: ExcludePredicate = () => false;
	/** Notes that cannot be read, or whose frontmatter is not valid YAML (see checkUnparsedNotes). */
	private unreadable: Set<string> = new Set();
	/** The page ids of notes whose frontmatter Obsidian does not give (see checkUnparsedNotes). */
	private unparsedPageIds: Map<string, string> = new Map();
	/**
	 * Notes whose `connie-page-id` is a page on another Confluence. The id is
	 * ignored until this publish has found or made the page on this one.
	 */
	readonly foreignPageIds: Set<string> = new Set();
	/** The tags that may become labels. Empty when the settings name no vocabulary file. */
	private vocabulary: Set<string> = new Set();
	/** Titles, folders and link targets of the whole publish set, once computePublishContext has run. */
	index = new PublishIndex([], DEFAULT_SETTINGS);
	private panels = new MetadataPanels(this.index, []);
	/** Problems with the run as a whole, or that the publisher found. */
	private runDiagnostics: Diagnostic[] = [];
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
		isExcluded: (path) => ["opted-out", "excluded"].includes(this.publishStatus(path)),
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

	/** Every note in the vault. */
	allNotes(): string[] {
		return this.vault.getMarkdownFiles().map((file) => file.path);
	}

	/** Every note with one of these statuses. */
	notesWithStatus(...statuses: PublishStatus[]): string[] {
		return this.allNotes().filter((path) => statuses.includes(this.publishStatus(path)));
	}

	/**
	 * Notes that are not published now, although nobody chose to unpublish them. The
	 * pages they have remain theirs.
	 */
	heldBackNotes(): string[] {
		return this.notesWithStatus("out-of-scope", "not-indexed", "unreadable", "not-a-page");
	}

	/** Notes that would be published, as far as anyone can tell before Obsidian has indexed them. */
	notIndexed(): string[] {
		return this.notesWithStatus("not-indexed").filter((path) => !this.needsOptIn(path));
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
		return this.foreignPageIds.has(path) ? undefined : this.writtenPageId(path);
	}

	/** The page id in a note that `pageIdOf` ignores (see foreignPageIds). */
	foreignIdOf(path: string): string | undefined {
		return this.foreignPageIds.has(path) ? this.writtenPageId(path) : undefined;
	}

	private writtenPageId(path: string): string | undefined {
		const frontmatter = this.frontmatterOf(path);
		const id = frontmatter ? frontmatter["connie-page-id"] : this.unparsedPageIds.get(path);
		return id == null || id === "" ? undefined : String(id);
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
	 * Read the vocabulary file, if there is one. When it cannot be read,
	 * labels are published unfiltered: an empty vocabulary would strip every label
	 * the plugin has applied so far.
	 */
	private async loadVocabulary(): Promise<void> {
		this.vocabulary = new Set();
		const path = this.settings.labelAllowlistFile;
		if (!path) return;
		try {
			this.vocabulary = vocabularyOf(readYaml(await this.readSettingsFile(path)));
			if (this.vocabulary.size === 0) throw new Error("it lists no terms. Write them as a YAML list");
		} catch (e) {
			this.recordDiagnostic(makeDiagnostic("setting-unusable", "(settings)", `Tag vocabulary ${path}`, errorText(e)));
		}
	}

	private async readSettingsFile(path: string): Promise<string> {
		const file = this.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) throw new Error("it does not exist in the vault");
		return this.vault.cachedRead(file);
	}

	/**
	 * Look into the notes whose frontmatter Obsidian does not give, because it has not
	 * indexed them yet or because it is not valid YAML. In the second case an author's
	 * `connie-publish: false` would go unseen, and writing the page id into the note
	 * fails. Both kinds can have a page, which must not look as if its note were gone.
	 */
	private async checkUnparsedNotes(): Promise<void> {
		this.unreadable = new Set();
		this.unparsedPageIds = new Map();
		for (const file of this.vault.getMarkdownFiles()) {
			const cache = this.metadataCache.getCache(file.path);
			if (cache && (cache.frontmatter || cache.sections?.[0]?.type !== "yaml")) continue;
			const text = await this.readNote(file);
			if (text === undefined) continue;
			const { frontmatter } = getFrontMatterInfo(text);
			const pageId = /^connie-page-id:\s*["']?(\d+)/m.exec(frontmatter)?.[1];
			if (pageId !== undefined) this.unparsedPageIds.set(file.path, pageId);
			if (!cache) continue;
			try {
				readYaml(frontmatter);
			} catch (error) {
				this.holdBack(file.path, error);
			}
		}
	}

	/** The text of a note, or undefined when it cannot be read, which holds the note back. */
	private async readNote(file: TFile): Promise<string | undefined> {
		try {
			return await this.vault.cachedRead(file);
		} catch (error) {
			this.holdBack(file.path, error);
			return undefined;
		}
	}

	/** Leave a note out, and report it when it would have been published, as far as anyone can tell. */
	private holdBack(path: string, error: unknown): void {
		const wouldBePublished = this.publishStatus(path) === "published";
		this.unreadable.add(path); // which changes its status
		if (wouldBePublished) this.recordDiagnostic(makeDiagnostic("note-unreadable", path, errorText(error)));
	}

	// -- publish context -----------------------------------------------------

	/**
	 * Work out the title of every page, the folder pages and where links lead, over
	 * every publishable note. A single note needs this too, because it can link to
	 * any other. Must run before a publish or a dry run.
	 *
	 * @param parentPageTitle the configured parent page's title, given only when
	 *   the root landing note may be written into that page (F7). The check does not know
	 *   it, and gives a description instead.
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
		await this.loadVocabulary();
		await this.checkUnparsedNotes();
		for (const path of this.notesWithStatus("not-a-page")) {
			const type = String(this.frontmatterOf(path)?.["connie-content-type"]);
			this.recordDiagnostic(makeDiagnostic("note-not-a-page", path, type, NOT_PUBLISHED_REASON["not-a-page"]));
		}

		const notes: NoteSource[] = [];
		for (const path of this.getAllPublishableFilePaths()) {
			const file = this.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) continue;
			// Titles from file names need no reading, which matters in a large vault.
			const text = this.settings.titleSource === "filename" ? "" : await this.readNote(file);
			if (text === undefined) continue;
			notes.push({ path, frontmatter: this.frontmatterOf(path), body: noteBody(text) });
		}
		const paths = notes.map(({ path }) => path);
		this.index = new PublishIndex(notes, this.settings, parentPageTitle);
		this.runDiagnostics.push(...this.index.diagnostics);
		if (this.settings.publishRootLanding && paths.length > 0 && !this.index.structure.rootLandingFile) {
			this.recordDiagnostic(makeDiagnostic("root-landing-refused", "(publish root)", this.whyNoRootLanding(paths)));
		}
		this.panels = new MetadataPanels(this.index, parsePropertyLines(this.settings.panelProperties));
		for (const { path, frontmatter } of notes) this.panels.addNote(path, frontmatter, this.linksOn(path));
		return paths;
	}

	private linksOn(path: string): LinkResolver {
		return new LinkResolver(path, this.index, this.vaultLinks, this.settings);
	}

	private whyNoRootLanding(paths: string[]): string {
		const root = commonFolderOf(paths);
		const reason = `there is no README or index note in ${root ? `"${root}"` : "the vault's top folder"}`;
		if (root === this.settings.folderToPublish) return reason;
		return `${reason}, which is the folder that all published notes share`;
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

	getDiagnostics(): Diagnostic[] {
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
	recordDiagnostic(diagnostic: Diagnostic): void {
		const key = JSON.stringify(diagnostic);
		if (!this.runDiagnostics.some((known) => JSON.stringify(known) === key)) this.runDiagnostics.push(diagnostic);
	}

	/** Convert a batch of notes, and the landing notes that give the folders around them their page. */
	async buildPageTree(paths: readonly string[]): Promise<BatchTree> {
		const inBatch = new Set<string>();
		const notConverted = new Map<string, string>();
		const files = new Map<string, LocalAdfFile>();
		const load = async (path: string) => {
			try {
				files.set(path, this.convert((await this.renderWithHash(path)).file));
			} catch (error) {
				notConverted.set(path, errorText(error));
			}
		};
		for (const path of paths) {
			if (this.publishStatus(path) !== "published") continue;
			inBatch.add(path);
			await load(path);
		}
		// The page of a folder is that of its landing note. Load the landing notes
		// this batch leaves out as well, or their folders would look as if they had
		// none. The publisher decides whether their content is written.
		for (const path of new Set([...files.keys()].flatMap((path) => this.index.landingNotesAbove(path)))) {
			if (!inBatch.has(path) && this.exists(path)) await load(path);
			if (notConverted.has(path)) files.set(path, this.convert(this.withoutContent(path)));
		}
		const tree = buildTree([...files.values()], {
			folderFileAdf: folderFile,
			structure: this.index.structure,
			rootLanding: this.index.rootLanding,
			folderTitle: this.index.folderTitleMap(),
		});
		return { tree, inBatch, notConverted };
	}

	/** Parse a rendered note, and report text that the library lost on the way. */
	private convert(file: MarkdownFile): LocalAdfFile {
		const page = convertMDtoADF(file, librarySettings(this.settings));
		// StructuredPublisher moves pages itself, so an update need not name a parent.
		page.dontChangeParentPageId = true;
		completePage(page.contents, file.contents, this.settings.confluenceBaseUrl, (kind, text) =>
			this.recordDiagnostic(makeDiagnostic(kind, file.absoluteFilePath, excerpt(text))),
		);
		return page;
	}

	/** Do everything to a note that comes before its upload, to find what is wrong with it. */
	async checkNote(path: string): Promise<void> {
		convertAdfToStorageFormat(this.convert((await this.renderPage(path)).file).contents);
	}

	// -- hashing / loading ---------------------------------------------------

	/** The fingerprint skip-unchanged compares (see publishHash.ts). */
	async computePublishHash(path: string): Promise<string> {
		return (await this.renderWithHash(path)).hash;
	}

	/** The fingerprint of what was last loaded for publishing, or nothing, which never matches. */
	getHashFor(path: string): string {
		return this.pages.get(path)?.hash ?? "";
	}

	/** The hash is taken at once, because the library cuts a leading `---` block out of the file that it converts. */
	private async renderWithHash(path: string): Promise<RenderedPage & { hash: string }> {
		const page = await this.renderPage(path);
		const { file, attachments, images } = page;
		const hash = publishHash(
			{
				title: file.pageTitle,
				contents: file.contents,
				frontmatter: file.frontmatter,
				parents: this.index.parentChainOf(path),
				files: await this.hashFiles([...attachments.map(({ vaultPath }) => vaultPath), ...images]),
			},
			this.settings,
		);
		return Object.assign(page, { hash });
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

	/** A note with nothing in it but what identifies its page and where that page belongs. */
	private withoutContent(path: string): MarkdownFile {
		const pinned = "connie-dont-change-parent-page";
		return this.markdownFile(path, "", { [pinned]: this.frontmatterOf(path)?.[pinned] });
	}

	/** A note as the library wants it. */
	private markdownFile(path: string, contents: string, frontmatter: Frontmatter): MarkdownFile {
		const pageTitle = this.index.titleOf(path) ?? "";
		return {
			pageTitle,
			folderName: baseName(parentOf(path)),
			absoluteFilePath: path,
			fileName: baseName(path),
			contents,
			// The library reads the title from connie-title before anything else.
			frontmatter: { ...frontmatter, "connie-title": pageTitle, "connie-page-id": this.pageIdOf(path) },
		};
	}

	/** Turn a note into the Markdown the library can parse. The note itself is not changed. */
	private async renderPage(path: string): Promise<RenderedPage> {
		const file = this.vault.getAbstractFileByPath(path);
		const plainTitle = this.index.plainTitleOf(path);
		if (!(file instanceof TFile) || plainTitle === undefined) {
			throw new Error(`${path} is not in the publish set.`);
		}
		const frontmatter = { ...this.frontmatterOf(path) };
		// With either of these, the library can make a blog post or refuse the note.
		delete frontmatter["connie-content-type"];
		delete frontmatter["connie-blog-post-date"];
		const links = this.linksOn(path);
		const diagnostics: Diagnostic[] = [];
		const report: ReportLink = (kind, target, detail) =>
			void diagnostics.push(makeDiagnostic(kind, path, target, detail));

		const body = noteBody(await this.vault.cachedRead(file));
		let contents = this.settings.removeRepeatedHeading ? removeRepeatedHeading(body, plainTitle) : body;
		contents = preprocessMarkdown(contents, links, report);

		const fields = this.panels.panelFor(path, frontmatter, links, report);
		if (fields.length > 0) contents = `${encodeBlock(METADATA_LANGUAGE, fields)}\n\n${contents}`;
		// The library removes a frontmatter block, and would take a horizontal rule
		// at the start of the text for one. Give it an empty block to remove.
		if (/^\s*---\n/.test(contents)) contents = `---\n\n---\n${contents}`;

		const { labels, dropped } = derivePageLabels(
			frontmatter,
			parsePropertyLines(this.settings.labelProperties),
			this.vocabulary,
		);
		const page: RenderedPage = {
			// The library publishes whatever is in `tags` as labels.
			file: this.markdownFile(path, contents, { ...frontmatter, tags: labels }),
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

	/** Write the id of a note's page into the note. */
	async savePageId(path: string, pageId: string): Promise<void> {
		if (this.pageIdOf(path) === pageId) return;
		await this.writeProperty(path, "connie-page-id", pageId);
		this.foreignPageIds.delete(path);
	}

	/** Write a property into a note, or take it out when the value is undefined. */
	async writeProperty(path: string, key: string, value: string | boolean | undefined): Promise<void> {
		const file = this.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return;
		await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
			if (value === undefined) delete frontmatter[key];
			else frontmatter[key] = value;
		});
	}
}

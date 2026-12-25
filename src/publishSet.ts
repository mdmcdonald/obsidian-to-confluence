/**
 * The publish set of one publish or check, and the page that each of its notes becomes.
 * `prepare` works out what depends on all notes together, so a page can only be asked for
 * once the titles, the folders and the link targets are known.
 */
import { convertMDtoADF, type MarkdownFile } from "@markdown-confluence/lib";
import { folderFile } from "@markdown-confluence/lib/dist/FolderFile.js";
import type { LocalAdfFile } from "@markdown-confluence/lib/dist/Publisher.js";
import SparkMD5 from "spark-md5";
import type ObsidianAdaptor from "./adaptors/obsidian";
import type { ReportDiagnostic } from "./adaptors/obsidian";
import { convertAdfToStorageFormat } from "./AdfToStorageFormat";
import { makeDiagnostic, type Diagnostic } from "./diagnostics";
import { buildTree, type FolderTreeNode } from "./folderTree";
import { librarySettings } from "./librarySettings";
import { LinkResolver, type AttachmentRequest } from "./linkResolver";
import type { ReportLink } from "./linkSyntax";
import { MetadataPanels } from "./metadataPanel";
import { preprocessMarkdown } from "./obsidianPreprocess";
import { completePage } from "./parsedPage";
import { baseName, parentOf } from "./paths";
import { parsePropertyLines, type Frontmatter, type PropertyLine } from "./propertyLists";
import { NOT_PUBLISHED_REASON } from "./publishFilter";
import { publishHash } from "./publishHash";
import { PublishIndex, type NoteSource } from "./publishIndex";
import { encodeBlock, METADATA_LANGUAGE } from "./sentinels";
import type { ObsidianPluginSettings } from "./settings";
import { derivePageLabels, vocabularyOf } from "./taxonomyLabels";
import { errorText, excerpt, noteBody } from "./text";
import { removeRepeatedHeading } from "./titleResolution";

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

/** The notes of a batch as a page tree (see folderTree.ts). */
interface BatchTree {
	tree: FolderTreeNode;
	/** The notes of the batch that are still to be published. The author may have changed some meanwhile. */
	inBatch: ReadonlySet<string>;
	/** Note → why it cannot be read or converted. The landing note of a folder is in the tree all the same, without its text. */
	notConverted: ReadonlyMap<string, string>;
}

/**
 * The tags that may become labels. Empty when the settings name no vocabulary file, and also
 * when it cannot be read: labels are then published unfiltered, because an empty vocabulary
 * would strip every label the plugin has applied so far.
 */
async function readVocabulary(vault: ObsidianAdaptor, report: ReportDiagnostic): Promise<ReadonlySet<string>> {
	const path = vault.settings.labelAllowlistFile;
	if (!path) return new Set();
	try {
		const vocabulary = vocabularyOf(await vault.readYaml(path));
		if (vocabulary.size === 0) throw new Error("it lists no terms. Write them as a YAML list");
		return vocabulary;
	} catch (e) {
		report(makeDiagnostic("setting-unusable", "(settings)", `Tag vocabulary ${path}`, errorText(e)));
		return new Set();
	}
}

export class PublishSet {
	/** The vault path of every note in the set. */
	readonly paths: readonly string[];
	private readonly settings: ObsidianPluginSettings;
	private readonly panels: MetadataPanels;
	private readonly labelProperties: PropertyLine[];
	/** Problems with the run as a whole, or that the publisher found, by all they say. */
	private readonly runDiagnostics = new Map<string, Diagnostic>();
	/** The latest rendering of each page. */
	private readonly pages = new Map<string, RenderedPage>();

	private constructor(
		readonly vault: ObsidianAdaptor,
		notes: readonly NoteSource[],
		/** Titles, folders and link targets of the whole set. */
		readonly index: PublishIndex,
		private readonly vocabulary: ReadonlySet<string>,
	) {
		this.settings = vault.settings;
		this.paths = notes.map(({ path }) => path);
		this.labelProperties = parsePropertyLines(this.settings.labelProperties);
		this.panels = new MetadataPanels(index, parsePropertyLines(this.settings.panelProperties));
		for (const { path, frontmatter } of notes) this.panels.addNote(path, frontmatter, this.linksOn(path));
	}

	/**
	 * Work out the title of every page, the folder pages and where links lead, over
	 * every publishable note. A single note needs this too, because it can link to
	 * any other.
	 *
	 * @param parentPageTitle the configured parent page's title, given only when
	 *   the root landing note may be written into that page (F7). The check does not know
	 *   it, and gives a description instead.
	 */
	static async prepare(vault: ObsidianAdaptor, parentPageTitle?: string): Promise<PublishSet> {
		const { settings } = vault;
		const found: Diagnostic[] = [];
		const report: ReportDiagnostic = (diagnostic) => void found.push(diagnostic);
		await vault.loadExclusionRules();
		if (vault.exclusionProblem) {
			const { setting, reason } = vault.exclusionProblem;
			report(makeDiagnostic("setting-unusable", "(settings)", setting, reason));
		}
		const vocabulary = await readVocabulary(vault, report);
		await vault.checkUnparsedNotes(report);
		for (const path of vault.notesWithStatus("not-a-page")) {
			const type = String(vault.frontmatterOf(path)?.["connie-content-type"]);
			report(makeDiagnostic("note-not-a-page", path, type, NOT_PUBLISHED_REASON["not-a-page"]));
		}

		const notes: NoteSource[] = [];
		for (const path of vault.notesWithStatus("published")) {
			if (!vault.exists(path)) continue; // deleted while the others were read
			// Titles from file names need no reading, which matters in a large vault.
			const text = settings.titleSource === "filename" ? "" : await vault.readOrHoldBack(path, report);
			if (text === undefined) continue;
			notes.push({ path, frontmatter: vault.frontmatterOf(path), body: noteBody(text) });
		}
		const index = new PublishIndex(notes, settings, parentPageTitle, vault.notReadable());
		const set = new PublishSet(vault, notes, index, vocabulary);
		for (const diagnostic of [...found, ...index.diagnostics]) set.recordDiagnostic(diagnostic);
		return set;
	}

	private linksOn(path: string): LinkResolver {
		return new LinkResolver(path, this.index, this.vault.links, this.settings);
	}

	getDiagnostics(): Diagnostic[] {
		return [...this.runDiagnostics.values(), ...[...this.pages.values()].flatMap((page) => page.diagnostics)];
	}

	/** Attachments the given page must upload before its content is published. */
	getAttachmentsFor(sourcePath: string): AttachmentRequest[] {
		return this.pages.get(sourcePath)?.attachments ?? [];
	}

	/** The labels this run derived for a page — the plugin's owned label set. */
	getLabelsFor(sourcePath: string): string[] {
		return this.pages.get(sourcePath)?.labels ?? [];
	}

	/** The labels that the vocabulary kept off a page. */
	getDroppedLabelsFor(sourcePath: string): string[] {
		return this.pages.get(sourcePath)?.droppedLabels ?? [];
	}

	/**
	 * Record a problem that does not come from rendering a page. The publisher can
	 * meet the same one in every batch, and once is enough.
	 */
	recordDiagnostic(diagnostic: Diagnostic): void {
		this.runDiagnostics.set(JSON.stringify(diagnostic), diagnostic);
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
		const isPublished = (path: string) =>
			this.vault.isStillPublished(path, (diagnostic) => this.recordDiagnostic(diagnostic));
		for (const path of paths) {
			if (!(await isPublished(path))) continue;
			inBatch.add(path);
			await load(path);
		}
		// The page of a folder is that of its landing note. Load the landing notes
		// this batch leaves out as well, or their folders would look as if they had
		// none. The publisher decides whether their content is written.
		for (const path of new Set([...files.keys()].flatMap((path) => this.index.landingNotesAbove(path)))) {
			if (!inBatch.has(path)) {
				if (await isPublished(path)) await load(path);
				else notConverted.set(path, "It is not published any more.");
			}
			if (notConverted.has(path)) files.set(path, this.convert(this.withoutContent(path)));
		}
		const tree = buildTree([...files.values()], { folderFileAdf: folderFile, index: this.index });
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
				const binary = await this.vault.readAttachment(path);
				if (binary) return `${path}:${SparkMD5.ArrayBuffer.hash(binary.contents)}`;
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
		return this.markdownFile(path, "", { [pinned]: this.vault.frontmatterOf(path)?.[pinned] });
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
			frontmatter: { ...frontmatter, "connie-title": pageTitle, "connie-page-id": this.vault.pageIdOf(path) },
		};
	}

	/** Turn a note into the Markdown the library can parse. The note itself is not changed. */
	private async renderPage(path: string): Promise<RenderedPage> {
		const plainTitle = this.index.plainTitleOf(path);
		if (!this.vault.exists(path) || plainTitle === undefined) {
			throw new Error(`${path} is not in the publish set.`);
		}
		const frontmatter = { ...this.vault.frontmatterOf(path) };
		// With either of these, the library can make a blog post or refuse the note.
		delete frontmatter["connie-content-type"];
		delete frontmatter["connie-blog-post-date"];
		const links = this.linksOn(path);
		const diagnostics: Diagnostic[] = [];
		const report: ReportLink = (kind, target, detail) =>
			void diagnostics.push(makeDiagnostic(kind, path, target, detail));

		const body = noteBody(await this.vault.read(path));
		let contents = this.settings.removeRepeatedHeading ? removeRepeatedHeading(body, plainTitle) : body;
		contents = preprocessMarkdown(contents, links, report);

		const fields = this.panels.panelFor(path, frontmatter, links, report);
		if (fields.length > 0) contents = `${encodeBlock(METADATA_LANGUAGE, fields)}\n\n${contents}`;
		// The library removes a frontmatter block, and would take a horizontal rule
		// at the start of the text for one. Give it an empty block to remove.
		if (/^\s*---\n/.test(contents)) contents = `---\n\n---\n${contents}`;

		const { labels, dropped } = derivePageLabels(frontmatter, this.labelProperties, this.vocabulary);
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
}

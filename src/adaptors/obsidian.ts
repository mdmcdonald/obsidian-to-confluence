/** What the vault says about its notes: which are published, their text and properties, and the files they use. */
import { Vault, MetadataCache, App, TFile, parseYaml } from "obsidian";
import type { BinaryFile, LoaderAdaptor } from "@markdown-confluence/lib";
import { lookup } from "mime-types";
import { makeDiagnostic, type Diagnostic } from "../diagnostics";
import type { VaultLinks } from "../linkResolver";
import { isImage } from "../linkSyntax";
import { isPathInFolder } from "../paths";
import {
	compileExcludes,
	isExcluded,
	isHeldBack,
	matchesExclusion,
	NotPublishedError,
	parseExcludeFile,
	publishStatus,
	type ExcludePredicate,
	type PublishScope,
	type PublishStatus,
} from "../publishFilter";
import type { Frontmatter } from "../propertyLists";
import type { ObsidianPluginSettings } from "../settings";
import { errorText, frontmatterBlock, withPlainDashes } from "../text";

export type ReportDiagnostic = (diagnostic: Diagnostic) => void;

/** As `parseYaml`, but with an error of one line. Obsidian's goes on with the text around the mistake. */
function readYaml(text: string): unknown {
	try {
		return parseYaml(text);
	} catch (error) {
		throw new Error(errorText(error).split("\n")[0].replace(/:$/, ""));
	}
}

/** What the frontmatter block of a note says. One with nothing but comments says nothing. */
function propertiesIn(block: string): Frontmatter | undefined {
	const properties = readYaml(block) ?? undefined;
	if (properties === undefined || isProperties(properties)) return properties;
	throw new Error("It is not a list of names and values, such as connie-publish: false");
}

function isProperties(value: unknown): value is Frontmatter {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What two lines of a frontmatter block say, when the block as a whole cannot be read. */
function propertiesByLine(block: string): Frontmatter {
	const valueOf = (property: string) => {
		const value = new RegExp(`^${property}:(.*)$`, "m").exec(block)?.[1];
		try {
			return value === undefined ? undefined : readYaml(value);
		} catch {
			return undefined;
		}
	};
	return Object.fromEntries(["connie-page-id", "connie-publish"].map((name) => [name, valueOf(name)]));
}

/** The part of the library's interface that its page writer uses. */
type NoteLoader = Pick<LoaderAdaptor, "readBinary">;

export default class ObsidianAdaptor implements NoteLoader {
	/** Which exclusion setting could not be used in full, if there is one, and why. */
	exclusionProblem: { setting: string; reason: string } | undefined;
	/** Compiled exclusion predicate, rebuilt by loadExclusionRules(). */
	private excludes: ExcludePredicate = () => false;
	/** Notes that cannot be read, or whose frontmatter is no list of names and values (see checkUnparsedNotes). */
	private readonly unreadable: Set<string> = new Set();
	/**
	 * What notes whose frontmatter Obsidian does not give say in `connie-page-id` and
	 * `connie-publish` (see checkUnparsedNotes and readToPublish).
	 */
	private readonly unparsed: Map<string, Frontmatter> = new Map();
	/**
	 * Notes whose `connie-page-id` is a page on another Confluence. The id is
	 * ignored until this publish has found or made the page on this one.
	 */
	readonly foreignPageIds: Set<string> = new Set();
	/** What the links in a note need to know of the vault. */
	readonly links: VaultLinks = {
		targetOf: (linkpath, sourcePath) => this.metadataCache.getFirstLinkpathDest(linkpath, sourcePath)?.path,
		kindOf: (path) => {
			if (path === "") return "folder"; // the vault itself
			const file = this.vault.getAbstractFileByPath(path);
			if (!file) return undefined;
			return file instanceof TFile ? "file" : "folder";
		},
		isExcluded: (path) => isExcluded(this.publishStatus(path)),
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

	notesWithStatus(status: PublishStatus): string[] {
		return this.allNotes().filter((path) => this.publishStatus(path) === status);
	}

	/**
	 * Notes that are not published now, although nobody chose to unpublish them. The
	 * pages they have remain theirs.
	 */
	heldBackNotes(): string[] {
		return this.allNotes().filter((path) => isHeldBack(this.publishStatus(path)));
	}

	/** Notes that Obsidian has not indexed yet, and that somebody would miss. */
	notIndexed(): string[] {
		return this.notesWithStatus("not-indexed").filter((path) => this.isMissed(path));
	}

	/** Whether it is not known what a note says, because it cannot be read now. */
	isUnreadable(path: string): boolean {
		return ["unreadable", "not-indexed"].includes(this.publishStatus(path));
	}

	/** Notes that would be published if they could be read. */
	notReadable(): string[] {
		return this.allNotes().filter((path) => this.isUnreadable(path) && this.wouldBePublished(path));
	}

	/** Whether a note that cannot be read now would be published if it could, as far as anyone can tell. */
	private wouldBePublished(path: string): boolean {
		const frontmatter = this.frontmatterOf(path) ?? this.unparsed.get(path);
		return publishStatus(path, { frontmatter }, { ...this.scope, unreadable: new Set() }) === "published";
	}

	/**
	 * Whether to report a note that cannot be read. One with `connie-publish: false` counts as
	 * well, because the page that it had before stays as it is.
	 */
	private isMissed(path: string): boolean {
		return !this.needsOptIn(path) || this.wouldBePublished(path);
	}

	/** Whether the vault still has this file. */
	exists(path: string): boolean {
		return this.vault.getAbstractFileByPath(path) instanceof TFile;
	}

	frontmatterOf(path: string): Frontmatter | undefined {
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
		const id = (this.frontmatterOf(path) ?? this.unparsed.get(path))?.["connie-page-id"];
		return id == null || id === "" ? undefined : String(id);
	}

	/**
	 * Read the exclusion patterns and compile them. When some cannot be used,
	 * `exclusionProblem` says why: the notes they were meant to hold back then look
	 * publishable.
	 */
	async loadExclusionRules(): Promise<void> {
		const inSettings = this.settings.excludeGlobs.filter((line) => !/^\s*#/.test(line));
		let inFile: string[] = [];
		const listPath = this.settings.excludeListFile;
		const listName = `Exclusion list file ${listPath}`;
		this.exclusionProblem = undefined;
		if (listPath) {
			try {
				inFile = parseExcludeFile(await this.read(listPath), listPath, readYaml);
			} catch (e) {
				this.exclusionProblem = { setting: listName, reason: errorText(e) };
			}
		}
		const { excludes, invalid } = compileExcludes([...inSettings, ...inFile]);
		this.excludes = excludes;
		if (invalid.length > 0) {
			const wrongInSettings = invalid.filter((line) => inSettings.includes(line));
			const [setting, wrong] =
				wrongInSettings.length > 0 ? ["Exclusion patterns", wrongInSettings] : [listName, invalid];
			const lines = wrong.map((line) => JSON.stringify(line)).join(", ");
			const advice = wrong.some((line) => line.includes("\\"))
				? "Write / in place of \\. If it stands before a special character in a name, write ? in place of both"
				: "Only if a name itself has the special character, write ? in place of it";
			this.exclusionProblem ??= {
				setting,
				reason: `cannot read ${lines} as a pattern, such as drafts/ or *.md. ${advice}`,
			};
		}
	}

	/** The text of a file. */
	async read(path: string): Promise<string> {
		const file = this.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) throw new Error("it does not exist in the vault");
		return this.vault.cachedRead(file);
	}

	/** What is in a YAML file. */
	async readYaml(path: string): Promise<unknown> {
		return readYaml(await this.read(path));
	}

	/**
	 * Look into the notes whose frontmatter Obsidian does not give, because it has not
	 * indexed them yet or because it is no list of names and values. In the second case the page
	 * id cannot be added to it, so the note is held back. Both kinds can have a page, which must
	 * not look as if its note were gone.
	 */
	async checkUnparsedNotes(report: ReportDiagnostic): Promise<void> {
		for (const path of this.allNotes()) await this.checkUnparsedNote(path, report);
	}

	private async checkUnparsedNote(path: string, report: ReportDiagnostic): Promise<void> {
		const cache = this.metadataCache.getCache(path);
		if (cache && (isProperties(cache.frontmatter) || cache.sections?.[0]?.type !== "yaml")) return;
		const text = await this.readOrHoldBack(path, report);
		if (text === undefined) return;
		const frontmatter = frontmatterBlock(text);
		this.unparsed.set(path, propertiesByLine(frontmatter));
		if (!cache) return;
		try {
			propertiesIn(frontmatter);
		} catch (error) {
			this.holdBack(path, error, report);
		}
	}

	/**
	 * The text of a note, and the properties in that very text. Those that Obsidian gives can be older, and
	 * a note that its author has just withdrawn would look published.
	 *
	 * @throws NotPublishedError when the note is not published any more.
	 */
	async readToPublish(path: string): Promise<{ text: string; properties: Frontmatter | undefined }> {
		const check = (status: PublishStatus) => {
			if (status !== "published") throw new NotPublishedError(status);
		};
		check(this.publishStatus(path));
		const text = await this.read(path);
		const frontmatter = frontmatterBlock(text);
		let properties: Frontmatter | undefined;
		try {
			properties = propertiesIn(frontmatter);
		} catch {
			this.unparsed.set(path, propertiesByLine(frontmatter)); // its page remains its own
			throw new NotPublishedError("unreadable");
		}
		check(publishStatus(path, { frontmatter: properties }, this.scope));
		return { text, properties };
	}

	/** The text of a note, or undefined when it cannot be read, which holds the note back. */
	async readOrHoldBack(path: string, report: ReportDiagnostic): Promise<string | undefined> {
		try {
			return await this.read(path);
		} catch (error) {
			this.holdBack(path, error, report);
			return undefined;
		}
	}

	/** Leave a note out, and report it when somebody would miss it. */
	private holdBack(path: string, error: unknown, report: ReportDiagnostic): void {
		this.unreadable.add(path);
		// One that is not indexed is reported as that.
		if (this.publishStatus(path) !== "unreadable" || !this.isMissed(path)) return;
		report(makeDiagnostic("note-unreadable", path, errorText(error)));
	}

	/** What the exclusion rules held back or were overruled on, for the dry run. */
	getExclusions(): { excluded: number; optedOut: number; overruled: string[] } {
		const inFolder = (path: string) => isPathInFolder(path, this.scope.folderToPublish);
		return {
			excluded: this.notesWithStatus("excluded").length,
			optedOut: this.notesWithStatus("opted-out").filter(inFolder).length,
			overruled: this.notesWithStatus("published").filter((path) => matchesExclusion(path, this.scope)),
		};
	}

	/** The image that a path in a note leads to, for the library to upload. */
	async readBinary(path: string, referencedFromFilePath: string): Promise<BinaryFile | false> {
		const image = this.metadataCache.getFirstLinkpathDest(path, referencedFromFilePath);
		return image && isImage(image.path) ? this.readAttachment(image.path) : false;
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
		await this.vault.process(file, (raw) => {
			const text = raw.replace(/^\uFEFF/, ""); // with a byte order mark, Obsidian would add a second block
			propertiesIn(frontmatterBlock(text)); // or it would write the property in place of a text
			return withPlainDashes(text); // or it would add a second block
		});
		await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
			if (value === undefined) delete frontmatter[key];
			else frontmatter[key] = value;
		});
	}
}

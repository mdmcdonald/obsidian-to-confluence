/**
 * Publishes notes to pages that follow the vault's folder hierarchy.
 *
 * The library's own Publisher builds its page tree from the files it is given, and
 * makes another hierarchy of it for each batch (see folderTree.ts).
 * This class takes its place, and adds what the library has no notion of:
 *
 *   - deciding which page each note gets, and making new ones (pagePreflight.ts);
 *   - writing the root landing note into the configured parent page (F7);
 *   - attaching the files a page links to (F4c);
 *   - keeping labels that people added in Confluence (F8);
 *   - moving pages under their folder with the move endpoint (reparent.ts).
 *
 * Turning a note into a page and writing it is still the library's work.
 */
import {
	Publisher,
	type ConfluenceNode,
	type LoaderAdaptor,
	type SettingsLoader,
	type UploadAdfFileResult,
} from "@markdown-confluence/lib";
import { prepareAdfToUpload } from "@markdown-confluence/lib/dist/AdfProcessing.js";
import { Api, type Models } from "confluence.js";
import SparkMD5 from "spark-md5";
import {
	BLANK_PAGE_TEXT,
	byLandingPriority,
	isFolderPagePath,
	isFolderPageText,
	readablePath,
	type FolderTreeNode,
} from "./folderTree";
import { makeDiagnostic } from "./diagnostics";
import type { DataCenterClient } from "./DataCenterClient";
import { isPageNotFound } from "./httpError";
import { librarySettings } from "./librarySettings";
import type { AttachmentRequest } from "./linkResolver";
import { checkPages, createMissingPages, type CheckedPages, type RefusedNote, type RemotePage } from "./pagePreflight";
import type { PublishSet } from "./publishSet";
import { labelsToOwn, labelsToPreserve, type OwnedLabels } from "./publishState";
import { planReparents, type ReparentMove } from "./reparent";
import type { ParentPage } from "./rootLanding";
import { errorText } from "./text";

export interface WrittenPage {
	path: string;
	upload: UploadAdfFileResult;
	/** The labels of the page that are the plugin's. */
	ownLabels: string[];
	/** The fingerprint of what was written. The note can be rendered again before the batch ends. */
	hash: string;
}

/** What became of a note or a folder page. */
export type PageResult = WrittenPage | RefusedNote;

export function isWritten(result: PageResult): result is WrittenPage {
	return "upload" in result;
}

/** What is known about Confluence before the first batch of a publish. */
export interface PublishTarget {
	parentPage: ParentPage;
	/** The account that publishes. */
	accountId: string;
	/** Page id → the note or folder it belongs to. Kept up to date as pages are created. */
	owners: Map<string, string>;
	/** Page id → the labels the plugin applied to it, for every page it has published before. */
	ownedLabels: ReadonlyMap<string, OwnedLabels>;
	/** Whether this page of the note is up to date, or gets its turn later in this run. */
	isTakenCareOf(path: string, pageId: string): boolean;
}

/** Private members of the library's Publisher that this relies on. It is pinned to 5.5.2. */
interface PageWriter {
	myAccountId: string;
	publishFile(node: ConfluenceNode): Promise<{ successfulUploadResult?: UploadAdfFileResult; reason?: string }>;
}

/** What the library needs to know of a page. */
const PAGE_FIELDS = ["version", "body.atlas_doc_format", "ancestors"];
const LOOKUP_FIELDS = [...PAGE_FIELDS, "space"];

const BLANK_PAGE = {
	type: "doc",
	version: 1,
	content: [{ type: "paragraph", content: [{ type: "text", text: BLANK_PAGE_TEXT }] }],
};

function remotePage(content: Models.Content): RemotePage {
	return {
		id: String(content.id),
		type: String(content.type),
		title: String(content.title),
		ancestorIds: (content.ancestors ?? []).map((ancestor) => String(ancestor.id)),
	};
}

/** Every page below the root of a tree, parents first, as the library writes it. */
function pagesToWrite(
	node: FolderTreeNode,
	fetched: ReadonlyMap<string, Models.Content>,
	ancestors: string[],
): ConfluenceNode[] {
	return node.children.flatMap((child) => {
		const pageId = String(child.file.pageId);
		const { ancestors: current = [], body, space, title, type, version } = fetched.get(pageId) as Models.Content;
		const page: ConfluenceNode = {
			file: { ...child.file, pageId, spaceKey: space?.key ?? "", pageUrl: "" },
			version: version?.number ?? 1,
			lastUpdatedBy: version?.by?.accountId ?? "NO ACCOUNT ID",
			existingPageData: {
				adfContent: JSON.parse(body?.atlas_doc_format?.value ?? "{}"),
				pageTitle: String(title),
				ancestors: current.map(({ id }) => ({ id: String(id) })),
				contentType: String(type),
			},
			ancestors,
		};
		return [page, ...pagesToWrite(child, fetched, [...ancestors, pageId])];
	});
}

/** Publishes the batches of one run. */
export class StructuredPublisher {
	/**
	 * Notes whose page was written, but not all of what belongs to it. They have to
	 * be published again although nothing in them has changed.
	 */
	readonly incomplete = new Set<string>();
	/**
	 * Made-up path of a folder page → its page id, once this run has found or made it. The page of a
	 * landing note that cannot be published now is only in `pageIds`.
	 */
	readonly folderPages = new Map<string, string>();
	/** Path of each note and folder page that this run has found or made a page for → its page id. */
	readonly pageIds = new Map<string, string>();
	/** Pages this run has written. Folder pages are part of many batches. */
	private readonly written = new Set<string>();
	/** Pages this run has made. */
	readonly made = new Set<string>();
	/** Folder page → the page of its landing note, for landing notes that cannot be published now. */
	private readonly heldBackLandings: ReadonlyMap<string, string>;
	/** Page id → its labels, as they were just before the page was written. */
	private readonly labels = new Map<string, Models.LabelArray>();
	/** The library's publisher, which writes one page at a time. */
	private readonly writer: PageWriter;

	constructor(
		readonly notes: PublishSet,
		private readonly client: DataCenterClient,
		plugins: ConstructorParameters<typeof Publisher>[3],
		private readonly target: PublishTarget,
	) {
		// The library asks for the settings and the whole publish set only in the method that this class replaces.
		const noSettings = undefined as unknown as SettingsLoader;
		const loader = notes.vault as unknown as LoaderAdaptor;
		// It asks for the labels of a page after it has written the page, and removes each one that it was
		// not given. It must not see one that a person has added in between.
		const contentLabels = Object.assign(new Api.ContentLabels(client), {
			getLabelsForContent: async ({ id }: { id: string }) => this.labels.get(id),
		});
		this.writer = new Publisher(loader, noSettings, { ...client, contentLabels }, plugins) as unknown as PageWriter;
		this.writer.myAccountId = target.accountId;
		this.heldBackLandings = new Map(
			[...target.owners]
				.flatMap(([pageId, path]) => {
					const folderPage = notes.index.folderPageAfter(path);
					return folderPage === undefined ? [] : [{ folderPage, pageId, path }];
				})
				.sort((a, b) => byLandingPriority(b.path, a.path)) // the last one counts
				.map(({ folderPage, pageId }) => [folderPage, pageId]),
		);
	}

	/** Publish one batch. */
	async publish(paths: readonly string[]): Promise<PageResult[]> {
		const { owners } = this.target;
		const inBatch = new Set(paths);
		const { tree: wanted, leftOut } = await this.notes.buildPageTree(paths);
		const { tree, refused, lifted, fetched } = await this.findOrMakePages(wanted);
		const pages = pagesToWrite(tree, fetched, [this.target.parentPage.id]);
		await Promise.all(pages.map((page) => this.savePageId(page)));
		for (const { file } of pages) {
			const { absoluteFilePath: path, pageId } = file;
			this.pageIds.set(path, pageId);
			if (isFolderPagePath(path)) {
				if (owners.has(pageId)) continue; // since an earlier batch, or by a landing note that cannot be read
				this.folderPages.set(path, pageId);
			}
			owners.set(pageId, path);
		}

		const root = this.rootPage(tree);
		const all = root ? [root, ...pages] : pages;
		prepareAdfToUpload(all, librarySettings(this.notes.vault.settings));
		const due = all.filter(({ file: { absoluteFilePath: path, pageId } }) => {
			if (this.written.has(pageId) || leftOut.has(path)) return false;
			// The page of a landing note that cannot be read just now keeps its text.
			if (isFolderPagePath(path)) return owners.get(pageId) === path;
			if (inBatch.has(path)) return true;
			// A landing note from outside this batch is only here to place its folder.
			return !this.target.isTakenCareOf(path, pageId);
		});
		const results = await Promise.all(due.map((page) => this.writePage(page)));
		const written = new Set(results.filter(isWritten).map(({ path }) => path));
		const failed = due.filter(({ file }) => !written.has(file.absoluteFilePath));
		const unfinished = due.filter((_, index) => {
			const result = results[index];
			return !isWritten(result) && !result.isLeftAlone;
		});

		// Over every page, not only the ones just written, so that a folder's page is
		// in its place when a single note is published. A page that someone else has edited
		// since stays where it is.
		const isOurs = ({ lastUpdatedBy }: ConfluenceNode) => lastUpdatedBy === this.target.accountId;
		const misplaced = await this.moveMisplacedPages(pages.filter((page) => isOurs(page) && !failed.includes(page)));
		this.retryFolderPages(pages, new Set([...unfinished.map(({ file }) => file.pageId), ...misplaced]), inBatch);

		const freed = lifted.filter((path) => written.has(path));
		const waiting = refused.filter(({ waitsFor }) => waitsFor !== undefined && freed.includes(waitsFor));
		return [
			...[...leftOut].filter(([path]) => inBatch.has(path)).map(([path, reason]) => ({ path, reason })),
			...results,
			...refused.filter((note) => !waiting.includes(note)),
			// The folder can have its title now, so publish it and put the lifted notes below it.
			...(freed.length > 0 ? await this.publish([...freed, ...waiting.map(({ path }) => path)]) : []),
		];
	}

	/** The pages of the folders above that of this note, outermost first. Undefined for one that this run has not come across. */
	parentIdsOf(path: string): (string | undefined)[] {
		return this.notes.index.parentChainOf(path).map((page) => this.pageIds.get(page));
	}

	/** Give every page of the tree the id of a page that exists, except the ones that cannot be published. */
	private async findOrMakePages(
		tree: FolderTreeNode,
	): Promise<CheckedPages & { fetched: Map<string, Models.Content> }> {
		const { ownedLabels, owners, parentPage } = this.target;
		const fetched = new Map<string, Models.Content>();
		const keep = (content: Models.Content): RemotePage => {
			fetched.set(String(content.id), content);
			return remotePage(content);
		};
		const checked = await checkPages(tree, {
			parentPageId: parentPage.id,
			aboveParentPage: parentPage.ancestorIds,
			ownerOf: (pageId) => owners.get(pageId),
			isRecorded: (pageId) => ownedLabels.has(pageId),
			titleOf: (path) => this.notes.index.titleOf(path),
			isUnreadable: (path) => this.notes.vault.isUnreadable(path),
			foreignIdOf: (path) => this.notes.vault.foreignIdOf(path),
			pageOfHeldBackLanding: (path) => this.heldBackLandings.get(path),
			knownFolderPage: (path) => this.folderPages.get(path),
			pageById: async (id) => {
				try {
					return keep(await this.client.content.getContentById({ id, expand: LOOKUP_FIELDS }));
				} catch (error) {
					if (isPageNotFound(error)) return undefined;
					throw error;
				}
			},
			pageByTitle: async (title) => {
				const { results } = await this.client.content.getContent({
					type: "page",
					spaceKey: parentPage.spaceKey,
					title,
					expand: LOOKUP_FIELDS,
				});
				return results[0] && keep(results[0]);
			},
		});
		const made = await createMissingPages(checked.tree, parentPage.id, async (file, parentId) => {
			const content = await this.client.content.createContent({
				space: { key: parentPage.spaceKey },
				ancestors: [{ id: parentId }],
				title: file.pageTitle,
				type: "page",
				body: { atlas_doc_format: { value: JSON.stringify(BLANK_PAGE), representation: "atlas_doc_format" } },
				expand: PAGE_FIELDS,
			});
			const { id } = keep({ ...content, space: { key: parentPage.spaceKey } } as Models.Content);
			this.made.add(id);
			return id;
		});
		return { tree: made.tree, refused: [...checked.refused, ...made.refused], lifted: checked.lifted, fetched };
	}

	/** Write the id of its page into a note, if the note may write to that page. */
	private async savePageId({ file, lastUpdatedBy }: ConfluenceNode): Promise<void> {
		const { absoluteFilePath: path, pageId } = file;
		if (lastUpdatedBy !== this.target.accountId) return;
		try {
			await this.notes.vault.savePageId(path, pageId);
		} catch (error) {
			// Only the title leads to its page until the id can be written, so try again next time.
			this.incomplete.add(path);
			this.notes.recordDiagnostic(makeDiagnostic("page-id-not-saved", path, pageId, errorText(error)));
		}
	}

	/**
	 * The configured parent page as a page to write, when the root landing note is
	 * in this batch. The library leaves the root of the tree out, and
	 * `dontChangeParentPageId` keeps it from sending a parent for this page.
	 */
	private rootPage(tree: FolderTreeNode): ConfluenceNode | undefined {
		if (tree.file.absoluteFilePath !== this.notes.index.rootLanding) return undefined;
		const { parentPage, accountId } = this.target;
		return {
			file: {
				...tree.file,
				pageId: parentPage.id,
				spaceKey: parentPage.spaceKey,
				pageUrl: "",
				pageTitle: parentPage.title,
				dontChangeParentPageId: true,
			},
			version: parentPage.version,
			// The library refuses a page that someone else edited last. rootLandingRefusal
			// has decided that already, and lets an empty page through.
			lastUpdatedBy: accountId,
			existingPageData: {
				adfContent: {} as ConfluenceNode["existingPageData"]["adfContent"],
				pageTitle: parentPage.title,
				ancestors: [],
				contentType: "page",
			},
			ancestors: [],
		};
	}

	private async writePage(page: ConfluenceNode): Promise<PageResult> {
		const { file } = page;
		const { absoluteFilePath: path } = file;
		try {
			const reason = await this.whyLeftAlone(page);
			if (reason !== undefined) return { path, reason, isLeftAlone: true };
		} catch (error) {
			return { path, reason: `Could not read the text of its page. ${errorText(error)}` };
		}
		let ownLabels: string[];
		// First, because a link to an attachment that is not there yet shows as broken.
		await this.uploadAttachments(path, file.pageId);
		try {
			const labels = await this.client.contentLabels.getLabelsForContent({ id: file.pageId });
			this.labels.set(file.pageId, labels);
			const remote = labels.results.map((label) => label.label ?? label.name);
			const owned = this.target.ownedLabels.get(file.pageId);
			ownLabels = labelsToOwn(owned, this.notes.getLabelsFor(path), remote);
			file.tags = [...file.tags, ...labelsToPreserve(owned, file.tags, remote)];
		} catch (error) {
			const reason = `Could not read the labels of its page, and publishing would remove any that people added. ${errorText(error)}`;
			return { path, reason };
		}
		const { successfulUploadResult: upload, reason } = await this.writer.publishFile(page);
		if (!upload) return { path, reason: reason ?? "The publisher gave no reason." };
		this.written.add(file.pageId);
		return { path, upload, ownLabels, hash: this.notes.getHashFor(path) };
	}

	/** Why the text of a page must stay, if someone else wrote it. */
	private async whyLeftAlone({ file, lastUpdatedBy }: ConfluenceNode): Promise<string | undefined> {
		const { absoluteFilePath: path, pageId } = file;
		if (lastUpdatedBy !== this.target.accountId) {
			return (
				`Its page (${pageId}) was last edited by "${lastUpdatedBy}", so it was left as it is. ` +
				"To replace that text, first save the page in Confluence with the account that publishes."
			);
		}
		// The author of a note decides what is on its page. Nobody decided on that of a folder
		// without one, and its title can be that of a page made by hand.
		if (!isFolderPagePath(path) || this.made.has(pageId) || this.target.ownedLabels.has(pageId)) return undefined;
		const { body } = await this.client.content.getContentById({ id: pageId, expand: ["body.storage"] });
		if (isFolderPageText(body?.storage?.value ?? "")) return undefined;
		return (
			`Its page (${pageId}) has a text that the plugin did not write, so it was left as it is. ` +
			"To replace it, put an index or README note with another text in the folder. " +
			"To get a list of the pages below it, remove the text in Confluence."
		);
	}

	/**
	 * Attach the files a page links to. The library's image pipeline cannot do it:
	 * it measures every file with `image-size`, which throws on a script or a
	 * notebook.
	 */
	private async uploadAttachments(path: string, pageId: string): Promise<void> {
		const requests = this.notes.getAttachmentsFor(path);
		if (requests.length === 0) return;

		// Attachment name → hash of its content, which is kept in the comment.
		let attached = new Map<string, string | undefined>();
		try {
			const { results } = await this.client.contentAttachments.getAttachments({ id: pageId });
			attached = new Map(results.map(({ title, metadata }) => [title, metadata?.comment]));
		} catch (error) {
			console.warn(`[Confluence] Could not list the attachments of page ${pageId}, so all are sent again:`, error);
		}
		for (const request of requests) {
			try {
				await this.uploadAttachment(request, pageId, attached.get(request.filename));
			} catch (error) {
				this.incomplete.add(path);
				this.notes.recordDiagnostic(makeDiagnostic("attachment-failed", path, request.vaultPath, errorText(error)));
			}
		}
	}

	private async uploadAttachment(
		{ vaultPath, filename }: AttachmentRequest,
		pageId: string,
		attachedHash: string | undefined,
	): Promise<void> {
		const binary = await this.notes.vault.readAttachment(vaultPath);
		if (!binary) throw new Error("The file is not in the vault.");
		const hash = SparkMD5.ArrayBuffer.hash(binary.contents);
		if (attachedHash === hash) return;
		await this.client.contentAttachments.createOrUpdateAttachments({
			id: pageId,
			attachments: [
				{
					file: Buffer.from(binary.contents),
					filename,
					minorEdit: true,
					comment: hash,
					contentType: binary.mimeType,
				},
			],
		});
	}

	/**
	 * Move every page that is not under its intended parent (see reparent.ts), and
	 * check that one of them arrived: Data Center has been seen to accept a parent
	 * and ignore it.
	 *
	 * @returns the ids of the pages that could not be moved.
	 */
	private async moveMisplacedPages(pages: ConfluenceNode[]): Promise<string[]> {
		const misplaced: string[] = [];
		let accepted: ReparentMove | undefined;
		for (const move of planReparents(pages, (id) => this.made.has(id))) {
			const { pageId, targetId, title, path } = move;
			try {
				await this.client.sendRequest({ url: `/api/content/${pageId}/move/append/${targetId}`, method: "PUT" });
				accepted = move;
			} catch (error) {
				misplaced.push(pageId);
				this.incomplete.add(path);
				this.notes.recordDiagnostic(makeDiagnostic("page-not-moved", readablePath(path), title, errorText(error)));
			}
		}
		// It would be the same for every page and every publish, so one page is looked at,
		// it is reported once, and the notes do not count as incomplete.
		if (accepted && !(await this.isUnder(accepted))) {
			this.notes.recordDiagnostic(
				makeDiagnostic("page-not-moved", "(folder structure)", "Confluence accepts page moves but ignores them"),
			);
		}
		return misplaced;
	}

	/**
	 * Only notes have a record of whether their page is up to date. When a folder page
	 * is not finished, publish one of the notes below it again next time, which brings
	 * the folder page along.
	 */
	private retryFolderPages(
		pages: readonly ConfluenceNode[],
		unfinished: ReadonlySet<string>,
		inBatch: ReadonlySet<string>,
	): void {
		for (const { file } of pages) {
			if (!isFolderPagePath(file.absoluteFilePath) || !unfinished.has(file.pageId)) continue;
			const note = pages.find(
				(page) => inBatch.has(page.file.absoluteFilePath) && page.ancestors.includes(file.pageId),
			);
			if (note) this.incomplete.add(note.file.absoluteFilePath);
		}
	}

	private async isUnder({ pageId, targetId }: ReparentMove): Promise<boolean> {
		try {
			const { ancestors } = await this.client.content.getContentById({ id: pageId, expand: ["ancestors"] });
			return String(ancestors?.at(-1)?.id) === targetId;
		} catch {
			return true; // The move was accepted, and nothing says otherwise.
		}
	}
}

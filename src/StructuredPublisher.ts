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
import { ensureAllFilesExistInConfluence } from "@markdown-confluence/lib/dist/TreeConfluence.js";
import type { Models } from "confluence.js";
import SparkMD5 from "spark-md5";
import type ObsidianAdaptor from "./adaptors/obsidian";
import type { AttachmentRequest } from "./attachments";
import {
	BLANK_PAGE_TEXT,
	folderPagePath,
	isFolderPagePath,
	isFolderPageText,
	readablePath,
	type FolderTreeNode,
} from "./folderTree";
import { makeDiagnostic } from "./diagnostics";
import type { DataCenterClient } from "./DataCenterClient";
import { isPageNotFound } from "./httpError";
import { checkPages, createMissingPages, type CheckedPages, type RemotePage } from "./pagePreflight";
import { labelsToOwn, labelsToPreserve, type OwnedLabels } from "./publishState";
import { planReparents } from "./reparent";
import type { ParentPage } from "./rootLanding";
import { errorText } from "./text";

/** What the library returns for each page it was asked to write. */
export interface PageResult {
	node: { file: { absoluteFilePath: string; pageId?: string } };
	successfulUploadResult?: UploadAdfFileResult;
	reason?: string;
	/** Its page shows what someone else wrote, so there is nothing to try again. */
	isLeftAlone?: boolean;
	/** The labels of the page that are the plugin's, once it is written. */
	ownLabels?: string[];
	/** See RefusedNote. */
	waitsFor?: string;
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
	publishFile(node: ConfluenceNode): Promise<PageResult>;
}

/** What the library needs to know of a page: these fields, and its space. */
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

/** Publishes the batches of one run. */
export class StructuredPublisher {
	/**
	 * Notes whose page was written, but not all of what belongs to it. They have to
	 * be published again although nothing in them has changed.
	 */
	readonly incomplete = new Set<string>();
	/** Made-up path of a folder page → its page id, once this run has found or made it. */
	readonly folderPages = new Map<string, string>();
	/** Path of each note and folder page that this run has found or made a page for → its page id. */
	readonly pageIds = new Map<string, string>();
	/** Pages this run has written. Folder pages are part of many batches. */
	private readonly written = new Set<string>();
	/** Pages this run has made. */
	private readonly made = new Set<string>();
	/** Folder page → the page of its landing note, for landing notes that cannot be published now. */
	private readonly heldBackLandings: ReadonlyMap<string, string>;
	/** The library's publisher, which writes one page at a time. */
	private readonly writer: PageWriter;
	/** The notes, as the library wants them. It asks for the whole publish set only in the method that this class replaces. */
	private readonly loadable: LoaderAdaptor;

	constructor(
		private readonly notes: ObsidianAdaptor,
		private readonly loader: SettingsLoader,
		private readonly client: DataCenterClient,
		plugins: ConstructorParameters<typeof Publisher>[3],
		private readonly target: PublishTarget,
	) {
		this.loadable = notes as unknown as LoaderAdaptor;
		this.writer = new Publisher(this.loadable, loader, client, plugins) as unknown as PageWriter;
		this.writer.myAccountId = target.accountId;
		const { index } = notes;
		this.heldBackLandings = new Map(
			[...target.owners].flatMap(([pageId, path]) => {
				const title = index.titleOf(path) === undefined ? index.titleOfFolderWithoutLanding(path) : undefined;
				return title === undefined ? [] : [[folderPagePath(title), pageId] as const];
			}),
		);
	}

	/**
	 * Publish one batch.
	 *
	 * @param notConverted see ObsidianAdaptor.buildPageTree.
	 */
	async publish(paths: readonly string[], notConverted: ReadonlySet<string>): Promise<PageResult[]> {
		const { owners } = this.target;
		const batch = await this.notes.loadPublished(paths);
		const inBatch = new Set(batch.map((note) => note.absoluteFilePath));

		const { tree, refused, lifted, fetched } = await this.findOrMakePages(
			await this.notes.buildPageTree(batch, notConverted),
		);
		const pages = await this.readyToWrite(tree, fetched);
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
		const due = (root ? [root, ...pages] : pages).filter(({ file: { absoluteFilePath: path, pageId } }) => {
			if (this.written.has(pageId)) return false;
			// The page of a landing note that cannot be read just now keeps its text.
			if (isFolderPagePath(path)) return owners.get(pageId) === path;
			if (inBatch.has(path)) return true;
			// A landing note from outside this batch is only here to place its folder.
			return !notConverted.has(path) && !this.target.isTakenCareOf(path, pageId);
		});
		const results = await Promise.all(due.map((page) => this.writePage(page)));
		const failed = due.filter((_, index) => !results[index].successfulUploadResult);
		const unfinished = due.filter((_, index) => results[index].reason && !results[index].isLeftAlone);

		// Over every page, not only the ones just written, so that a folder's page is
		// in its place when a single note is published. A page that someone else has edited
		// since stays where it is.
		const isOurs = ({ lastUpdatedBy }: ConfluenceNode) => lastUpdatedBy === this.target.accountId;
		const misplaced = await this.moveMisplacedPages(pages.filter((page) => isOurs(page) && !failed.includes(page)));
		this.retryFolderPages(pages, new Set([...unfinished.map(({ file }) => file.pageId), ...misplaced]), inBatch);

		const freed = lifted.filter((path) =>
			results.some(({ node, successfulUploadResult }) => successfulUploadResult && node.file.absoluteFilePath === path),
		);
		const waiting = refused.filter(({ waitsFor }) => waitsFor !== undefined && freed.includes(waitsFor));
		return [
			...results,
			...refused
				.filter((note) => !waiting.includes(note))
				.map(({ path, ...refusal }) => ({ node: { file: { absoluteFilePath: path } }, ...refusal })),
			// The folder can have its title now, so publish it and put the lifted notes below it.
			...(freed.length > 0 ? await this.publish([...freed, ...waiting.map(({ path }) => path)], notConverted) : []),
		];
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
		const checked = await checkPages(this.withKnownFolderPages(tree), {
			parentPageId: parentPage.id,
			aboveParentPage: parentPage.ancestorIds,
			ownerOf: (pageId) => owners.get(pageId),
			isRecorded: (pageId) => ownedLabels.has(pageId),
			titleOf: (path) => this.notes.index.titleOf(path),
			foreignIdOf: (path) => this.notes.foreignIdOf(path),
			pageOfHeldBackLanding: (path) => this.heldBackLandings.get(path),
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

	/** Folder pages recur in every batch, so look each one up by id after the first time. */
	private withKnownFolderPages(node: FolderTreeNode): FolderTreeNode {
		const pageId = node.file.pageId ?? this.folderPages.get(node.file.absoluteFilePath);
		return {
			...node,
			file: { ...node.file, pageId },
			children: node.children.map((child) => this.withKnownFolderPages(child)),
		};
	}

	/**
	 * The pages of a tree as the library writes them. It looks every page up itself, and
	 * is answered with what was just fetched.
	 */
	private readyToWrite(tree: FolderTreeNode, fetched: ReadonlyMap<string, Models.Content>): Promise<ConfluenceNode[]> {
		const { accountId, parentPage } = this.target;
		const client = { content: { getContentById: async ({ id }: { id: string }) => fetched.get(id) } };
		const notes: Pick<LoaderAdaptor, "updateMarkdownValues"> = {
			// A note only gets the id of a page that it may write to.
			updateMarkdownValues: async (path, values) => {
				const isOurs = fetched.get(String(values.pageId))?.version?.by?.accountId === accountId;
				if (!isOurs) return;
				try {
					await this.notes.updateMarkdownValues(path, values);
				} catch (error) {
					// The record knows the page as well, as long as the note keeps its path.
					this.incomplete.add(path);
					this.notes.recordDiagnostic(
						makeDiagnostic("page-id-not-saved", path, String(values.pageId), errorText(error)),
					);
				}
			},
		};
		return ensureAllFilesExistInConfluence(
			client as unknown as DataCenterClient,
			notes as LoaderAdaptor,
			tree,
			parentPage.spaceKey,
			parentPage.id,
			parentPage.id,
			this.loader.load(),
		);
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
		try {
			const reason = await this.whyLeftAlone(page);
			if (reason !== undefined) return { node: page, reason, isLeftAlone: true };
		} catch (error) {
			return { node: page, reason: `Could not read the text of its page. ${errorText(error)}` };
		}
		let ownLabels: string[];
		// First, because a link to an attachment that is not there yet shows as broken.
		await this.uploadAttachments(file.absoluteFilePath, file.pageId);
		try {
			const { results } = await this.client.contentLabels.getLabelsForContent({ id: file.pageId });
			const remote = results.map((label) => label.label ?? label.name);
			const owned = this.target.ownedLabels.get(file.pageId);
			ownLabels = labelsToOwn(owned, this.notes.getLabelsFor(file.absoluteFilePath), remote);
			file.tags = [...file.tags, ...labelsToPreserve(owned, file.tags, remote)];
		} catch (error) {
			const reason = `Could not read the labels of its page, and publishing would remove any that people added. ${errorText(error)}`;
			return { node: page, reason };
		}
		const result = await this.writer.publishFile(page);
		if (result.successfulUploadResult) this.written.add(file.pageId);
		return { ...result, ownLabels };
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
		const binary = await this.notes.readAttachment(vaultPath);
		if (!binary) throw new Error("The file is not in the vault.");
		const hash = new SparkMD5.ArrayBuffer().append(binary.contents).end();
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
	 * check that it arrived: Data Center has been seen to accept a parent and
	 * ignore it.
	 *
	 * @returns the ids of the pages that could not be moved.
	 */
	private async moveMisplacedPages(pages: ConfluenceNode[]): Promise<string[]> {
		const misplaced: string[] = [];
		for (const { pageId, targetId, title, path } of planReparents(pages, (id) => this.made.has(id))) {
			try {
				await this.client.sendRequest({ url: `/api/content/${pageId}/move/append/${targetId}`, method: "PUT" });
			} catch (error) {
				misplaced.push(pageId);
				this.incomplete.add(path);
				this.notes.recordDiagnostic(makeDiagnostic("page-not-moved", readablePath(path), title, errorText(error)));
				continue;
			}
			if (await this.isUnder(pageId, targetId)) continue;
			// It would be the same for every page and every publish, so it is reported
			// once and the notes do not count as incomplete.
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

	private async isUnder(pageId: string, parentId: string): Promise<boolean> {
		try {
			const { ancestors } = await this.client.content.getContentById({ id: pageId, expand: ["ancestors"] });
			return String(ancestors?.at(-1)?.id) === parentId;
		} catch {
			return true; // The move was accepted, and nothing says otherwise.
		}
	}
}

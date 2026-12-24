/**
 * Publishes notes to pages that follow the vault's folder hierarchy, or that are all
 * directly under the parent page when "Preserve folder structure" is off.
 *
 * The library's own Publisher builds its page tree from the files it is given, and
 * makes another hierarchy of it for each batch (see folderTree.ts).
 * This class takes its place, and adds what the library has no notion of:
 *
 *   - checking every page before the first write (pagePreflight.ts);
 *   - writing the root landing note into the configured parent page (F7);
 *   - attaching the files a page links to (F4c);
 *   - keeping labels that people added in Confluence (F8);
 *   - moving pages under their folder with the move endpoint (reparent.ts).
 *
 * Creating pages and writing their content is still the library's work.
 */
import {
	Publisher,
	type ConfluenceNode,
	type LoaderAdaptor,
	type SettingsLoader,
	type UploadAdfFileResult,
} from "@markdown-confluence/lib";
import { ensureAllFilesExistInConfluence } from "@markdown-confluence/lib/dist/TreeConfluence.js";
import type { Models, Parameters as Requests } from "confluence.js";
import SparkMD5 from "spark-md5";
import type ObsidianAdaptor from "./adaptors/obsidian";
import type { AttachmentRequest } from "./attachments";
import { isFolderPagePath, readablePath, type FolderTreeNode } from "./folderTree";
import { makeDiagnostic } from "./linkDiagnostics";
import type { DataCenterClient } from "./DataCenterClient";
import { isPageNotFound } from "./httpError";
import { checkPages, type RefusedNote, type RemotePage } from "./pagePreflight";
import { labelsToPreserve } from "./publishState";
import { planReparents } from "./reparent";
import type { ParentPage } from "./rootLanding";
import { errorText } from "./text";

/** What the library returns for each page it was asked to write. */
export interface PageResult {
	node: { file: { absoluteFilePath: string; pageId?: string } };
	successfulUploadResult?: UploadAdfFileResult;
	reason?: string;
	/** See RefusedNote. */
	waitsFor?: string;
}

/** What is known about Confluence before the first batch of a publish. */
export interface PublishTarget {
	parentPage: ParentPage;
	/** The account that publishes. */
	accountId: string;
	/** Page id → the note it belongs to. Kept up to date as pages are created. */
	owners: Map<string, string>;
	/** Page id → the labels the plugin applied to it. */
	ownedLabels: ReadonlyMap<string, ReadonlySet<string>>;
	/** Whether the note's page is up to date, or gets its turn later in this run. */
	isTakenCareOf(path: string): boolean;
}

/** Private members of the library's Publisher that this relies on. It is pinned to 5.5.2. */
interface PageWriter {
	myAccountId: string;
	publishFile(node: ConfluenceNode): Promise<PageResult>;
}

/** What the library asks for when it looks a page up. */
const PAGE_FIELDS = ["version", "body.atlas_doc_format", "ancestors", "space"];

function remotePage(content: Models.Content): RemotePage {
	return {
		id: String(content.id),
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
	private readonly folderPages = new Map<string, string>();
	/** Pages this run has written. Folder pages are part of many batches. */
	private readonly written = new Set<string>();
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
	}

	/**
	 * Publish one batch.
	 *
	 * @param notConverted see ObsidianAdaptor.buildPageTree.
	 */
	async publish(paths: readonly string[], notConverted: ReadonlySet<string>): Promise<PageResult[]> {
		const { parentPage, owners } = this.target;
		const settings = this.loader.load();
		const batch = await this.notes.loadPublished(paths);
		const inBatch = new Set(batch.map((note) => note.absoluteFilePath));

		const { tree, refused, fetched } = await this.checkPages(await this.notes.buildPageTree(batch, notConverted));
		const pages = await ensureAllFilesExistInConfluence(
			this.clientWith(fetched),
			this.loadable,
			tree,
			parentPage.spaceKey,
			parentPage.id,
			parentPage.id,
			settings,
		);
		for (const { file } of pages) {
			if (isFolderPagePath(file.absoluteFilePath)) this.folderPages.set(file.absoluteFilePath, file.pageId);
			else owners.set(file.pageId, file.absoluteFilePath);
		}

		const root = this.rootPage(tree);
		const due = (root ? [root, ...pages] : pages).filter(({ file: { absoluteFilePath: path, pageId } }) => {
			if (this.written.has(pageId)) return false;
			// A landing note from outside this batch is only here to place its folder.
			return inBatch.has(path) || isFolderPagePath(path) || !this.target.isTakenCareOf(path);
		});
		const results = await Promise.all(due.map((page) => this.writePage(page)));

		// Over every page, not only the ones just written, so that a folder's page is
		// in its place when a single note is published.
		await this.moveMisplacedPages(pages);
		return [
			...results,
			...refused.map(({ path, ...refusal }) => ({ node: { file: { absoluteFilePath: path } }, ...refusal })),
		];
	}

	private async checkPages(
		tree: FolderTreeNode,
	): Promise<{ tree: FolderTreeNode; refused: RefusedNote[]; fetched: Map<string, unknown> }> {
		const fetched = new Map<string, unknown>();
		const keep = (content: Models.Content): RemotePage => {
			fetched.set(String(content.id), content);
			return remotePage(content);
		};
		const result = await checkPages(this.withKnownFolderPages(tree), {
			parentPageId: this.target.parentPage.id,
			ownerOf: (pageId) => this.target.owners.get(pageId),
			titleOf: (path) => this.notes.index.titleOf(path),
			pageById: async (id) => {
				try {
					return keep(await this.client.content.getContentById({ id, expand: PAGE_FIELDS }));
				} catch (error) {
					if (isPageNotFound(error)) return undefined;
					throw error;
				}
			},
			pageByTitle: async (title) => {
				const { results } = await this.client.content.getContent({
					type: "page",
					spaceKey: this.target.parentPage.spaceKey,
					title,
					expand: PAGE_FIELDS,
				});
				return results[0] && keep(results[0]);
			},
		});
		return { ...result, fetched };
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

	/** The client for the library's own lookups, which answers with what the check just fetched. */
	private clientWith(fetched: ReadonlyMap<string, unknown>): DataCenterClient {
		const { content } = this.client;
		return {
			content: {
				getContentById: async (parameters: { id: string }) =>
					fetched.get(String(parameters.id)) ?? content.getContentById(parameters),
				getContent: (parameters: Requests.GetContent) => content.getContent(parameters),
				createContent: (parameters: Requests.CreateContent) => content.createContent(parameters),
			},
		} as unknown as DataCenterClient;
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
		// First, because a link to an attachment that is not there yet shows as broken.
		await this.uploadAttachments(file.absoluteFilePath, file.pageId);
		try {
			const { results } = await this.client.contentLabels.getLabelsForContent({ id: file.pageId });
			const remote = results.map((label) => label.label ?? label.name);
			file.tags = [...file.tags, ...labelsToPreserve(this.target.ownedLabels.get(file.pageId), file.tags, remote)];
		} catch (error) {
			const reason = `Could not read the labels of its page, and publishing would remove any that people added. ${errorText(error)}`;
			return { node: page, reason };
		}
		const result = await this.writer.publishFile(page);
		if (result.successfulUploadResult) this.written.add(file.pageId);
		return result;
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
	 */
	private async moveMisplacedPages(pages: ConfluenceNode[]): Promise<void> {
		for (const { pageId, targetId, title, path } of planReparents(pages)) {
			try {
				await this.client.sendRequest({ url: `/api/content/${pageId}/move/append/${targetId}`, method: "PUT" });
			} catch (error) {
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

/**
 * One publish, from the choice of notes to the clean-up after deleted ones.
 *
 * A run works on its own copy of the settings. The publish records are saved
 * after every batch, so a run that is interrupted does not start again from the
 * first note.
 */
import { MermaidRendererPlugin } from "@markdown-confluence/lib";
import type ObsidianAdaptor from "./adaptors/obsidian";
import { publishProblem } from "./connection";
import type { DataCenterClient } from "./DataCenterClient";
import { isFolderPagePath, readablePath } from "./folderTree";
import { makeDiagnostic } from "./diagnostics";
import type { MermaidPngRenderer } from "./MermaidPngRenderer";
import { handleOrphanPages } from "./orphanPages";
import type { RefusedNote } from "./pagePreflight";
import { codeBlocks, type AdfNode } from "./parsedPage";
import { NOT_PUBLISHED_REASON } from "./publishFilter";
import type { PublishedNote, UploadResults } from "./publishResults";
import {
	detectOrphans,
	isOnServer,
	notesWithForeignIds,
	ownedLabels,
	pageOwners,
	recordPublished,
	separateReplacedNotes,
	type PublishHistory,
	type PublishRecord,
} from "./publishState";
import { rootLandingRefusal, type ParentPage } from "./rootLanding";
import type { ObsidianPluginSettings } from "./settings";
import { isWritten, StructuredPublisher, type WrittenPage } from "./StructuredPublisher";
import { errorText, excerpt } from "./text";

export interface PublishRunParts {
	/** As returned by `runSettings`. */
	settings: ObsidianPluginSettings;
	adaptor: ObsidianAdaptor;
	client: DataCenterClient;
	diagrams: Pick<MermaidPngRenderer, "captureMermaidCharts" | "failures">;
	/** Changed in place as pages are written. */
	history: PublishHistory;
	saveHistory(): Promise<void>;
	/** Called with a short text while the publish goes on. */
	onProgress(message: string): void;
	/** Asked before each step. A run stops after the batch it is working on. */
	isStopped(): boolean;
}

/** What the end of a publish has to say about the pages of deleted notes. */
type CleanUp = Pick<UploadResults, "orphansHandled" | "warning">;

function pageUrl(baseUrl: string, pageId: string): string {
	return `${baseUrl}/pages/viewpage.action?pageId=${encodeURIComponent(pageId)}`;
}

export class PublishRun {
	/** The notes that were not published, by path. A later success removes one. */
	private readonly failures = new Map<string, RefusedNote>();
	/** The notes whose page this run has written, by path. */
	private readonly published = new Map<string, PublishedNote>();
	/** The notes that were left out because they have not changed. */
	private readonly unchanged = new Set<string>();
	/** The notes this run has to publish. */
	private readonly due = new Set<string>();

	constructor(private readonly parts: PublishRunParts) {}

	/**
	 * Publish every note, or the one at `onlyPath`.
	 *
	 * @param force publish notes that have not changed as well.
	 */
	async publish(onlyPath?: string, force = false): Promise<UploadResults> {
		const { adaptor, settings } = this.parts;
		const problem = publishProblem(settings);
		if (problem) throw new Error(problem);
		const { parentPage, accountId } = await this.connect();

		// Titles and link targets depend on every note, so this covers the whole
		// publish set even when one note is published.
		const refusal = settings.publishRootLanding ? rootLandingRefusal(parentPage, accountId) : undefined;
		const canWriteParent = settings.publishRootLanding && refusal === undefined;
		const allPaths = await adaptor.computePublishContext(canWriteParent ? parentPage.title : undefined);
		if (refusal) adaptor.recordDiagnostic(makeDiagnostic("root-landing-refused", "(publish root)", refusal));
		if (adaptor.exclusionProblem) {
			const { setting, reason } = adaptor.exclusionProblem;
			throw new Error(
				`${setting}: ${reason}. Nothing was published, because the plugin cannot tell which notes to leave out.`,
			);
		}
		if (!onlyPath) this.reportNotIndexed();

		const owners = this.settleOwnership(allPaths);
		const canSkip = !onlyPath && !force;
		for (const path of onlyPath ? [onlyPath] : allPaths) {
			if (this.parts.isStopped()) break;
			if (canSkip && (await this.isUnchanged(path, owners))) this.unchanged.add(path);
			else this.due.add(path);
		}
		const publisher = this.publisherFor(owners, parentPage, accountId);
		await this.publishInBatches([...this.due], publisher);
		await this.publishWaiting(publisher);
		await this.followFolders(allPaths, publisher, onlyPath === undefined);

		// Only a full publish knows every live note, so only it can tell which pages
		// have lost theirs.
		let cleanUp: CleanUp = { orphansHandled: null };
		if (!onlyPath && !this.parts.isStopped()) {
			try {
				cleanUp = await this.removeDeletedNotes(allPaths, publisher);
				await this.parts.saveHistory();
			} catch (error) {
				console.error("[Confluence] Could not check for pages whose note is gone:", error);
			}
		}

		return {
			published: [...this.published.values()],
			failedFiles: [...this.failures.values()].map(({ path, reason }) => ({ fileName: readablePath(path), reason })),
			renamedFiles: adaptor.index.renames,
			skipped: this.unchanged.size,
			diagnostics: adaptor.getDiagnostics(),
			...cleanUp,
		};
	}

	/** Read the parent page and the account. Without them no note can be published. */
	private async connect(): Promise<{ parentPage: ParentPage; accountId: string }> {
		const { client, settings } = this.parts;
		const { id: accountId } = await client.currentAccount();
		const id = settings.confluenceParentId;
		try {
			const expand = ["space", "version", "body.storage", "ancestors"];
			const page = await client.content.getContentById({ id, expand });
			if (page.type !== undefined && page.type !== "page") throw new Error(`It is a ${page.type} and not a page.`);
			if (!page.space?.key) throw new Error("Confluence did not say which space it is in.");
			const parentPage = {
				id: String(page.id),
				title: page.title ?? "",
				spaceKey: page.space.key,
				version: page.version?.number ?? 1,
				body: page.body?.storage?.value ?? "",
				ancestorIds: (page.ancestors ?? []).map((ancestor) => String(ancestor.id)),
				lastEditor: page.version?.by?.accountId,
			};
			return { parentPage, accountId };
		} catch (error) {
			throw new Error(`Could not read the parent page (${id}). ${errorText(error)}`);
		}
	}

	/** Work out which note each known page belongs to: page id → path. */
	private settleOwnership(allPaths: string[]): Map<string, string> {
		const { adaptor, history, settings } = this.parts;
		const server = settings.confluenceBaseUrl;
		const pageIdOf = (path: string) => adaptor.pageIdOf(path);
		// Page ids from another Confluence can belong to any page on this one. Those
		// notes' pages are found by title instead.
		const foreign = notesWithForeignIds(adaptor.allNotes(), pageIdOf, history.publishedPages, server);
		for (const path of foreign) adaptor.foreignPageIds.add(path);
		history.publishedPages = separateReplacedNotes(history.publishedPages, pageIdOf, server);
		return pageOwners([...allPaths, ...adaptor.heldBackNotes()], pageIdOf, history.publishedPages, server);
	}

	/** Nothing is known about these notes yet, not even whether they are to be published. */
	private reportNotIndexed(): void {
		for (const path of this.parts.adaptor.notIndexed()) {
			this.failures.set(path, { path, reason: NOT_PUBLISHED_REASON["not-indexed"] });
		}
	}

	private publisherFor(owners: Map<string, string>, parentPage: ParentPage, accountId: string): StructuredPublisher {
		const { adaptor, client, diagrams, history, settings } = this.parts;
		const plugins = [new MermaidRendererPlugin(diagrams)];
		return new StructuredPublisher(adaptor, client, plugins, {
			parentPage,
			accountId,
			owners,
			ownedLabels: ownedLabels(history.publishedPages, settings.confluenceBaseUrl),
			isTakenCareOf: (path, pageId) => {
				const record = this.recordOf(path);
				return this.due.has(path) || (record?.pageId === pageId && record.hash !== "");
			},
		});
	}

	/** Whether the page this note was last published to still shows what it would show now. */
	private async isUnchanged(path: string, owners: ReadonlyMap<string, string>): Promise<boolean> {
		const record = this.recordOf(path);
		if (!record?.pageId || !record.hash) return false;
		// The page can belong to another note by now, or the author has pointed this one
		// at another page. The root landing note can still carry the id of a page of its own
		// from before, and then `owners` does not give it the parent page.
		if (!record.isParentPage && owners.get(record.pageId) !== path) return false;
		try {
			return record.hash === (await this.parts.adaptor.computePublishHash(path));
		} catch {
			return false; // Publishing the note runs into the same problem, and reports it.
		}
	}

	/**
	 * Publish the notes whose title was still held by the page of another note, when
	 * that page has its new title. That can free the title for the next one.
	 */
	private async publishWaiting(publisher: StructuredPublisher): Promise<void> {
		let before = -1;
		while (this.published.size > before) {
			before = this.published.size;
			const waiting = [...this.failures.values()].filter(
				({ waitsFor }) => waitsFor !== undefined && this.published.has(waitsFor),
			);
			await this.publishInBatches(
				waiting.map(({ path }) => path),
				publisher,
			);
		}
	}

	/**
	 * A folder can have another page now, because its landing note was replaced or its
	 * page was deleted in Confluence. Notes in it that have not changed were left out,
	 * and have to follow to that page.
	 *
	 * @param now publish them in this run. Otherwise the next full publish does it.
	 */
	private async followFolders(paths: string[], publisher: StructuredPublisher, now: boolean): Promise<void> {
		const left = paths.filter((path) => {
			const record = this.recordOf(path);
			const parentId = publisher.parentIdOf(path);
			return record?.hash && parentId !== undefined && record.parentId !== parentId;
		});
		for (const path of left) this.publishAgain(path);
		if (!now) return;
		const following = left.filter((path) => this.unchanged.has(path));
		for (const path of following) this.due.add(path);
		await this.publishInBatches(following, publisher);
	}

	private async publishInBatches(paths: string[], publisher: StructuredPublisher): Promise<void> {
		const size = Math.max(1, this.parts.settings.batchSize || 20);
		for (let start = 0; start < paths.length; start += size) {
			if (this.parts.isStopped()) return;
			const { failures, published, unchanged } = this;
			const skipped = unchanged.size > 0 ? ` ⏭${unchanged.size}` : "";
			this.parts.onProgress(`${start} of ${paths.length} (✓${published.size} ✗${failures.size}${skipped})`);
			await this.publishBatch(paths.slice(start, start + size), publisher);
		}
	}

	private async publishBatch(batch: string[], publisher: StructuredPublisher): Promise<void> {
		const paths = batch.filter((path) => !this.published.has(path));
		const reported = new Set<string>();
		try {
			for (const result of paths.length > 0 ? await publisher.publish(paths) : []) {
				reported.add(result.path);
				if (isWritten(result)) this.record(result, publisher);
				else this.fail(result);
			}
			for (const path of paths) {
				if (!reported.has(path)) this.fail({ path, reason: this.whyMissing(path) });
			}
		} catch (error) {
			console.error("[Confluence] A batch failed:", error);
			for (const path of paths) this.fail({ path, reason: errorText(error) });
		}
		// Also landing notes that this run does not write: their page is moved all the same.
		for (const path of publisher.incomplete) this.publishAgain(path);
		this.releaseFolderPages(publisher);
		try {
			await this.parts.saveHistory();
		} catch (error) {
			console.warn("[Confluence] Could not save the publish records after a batch:", error);
		}
	}

	/**
	 * A folder without a landing note can take over the page of a deleted note with its
	 * title. The page is in use again, so the clean-up must not find it in that note's record.
	 */
	private releaseFolderPages(publisher: StructuredPublisher): void {
		const { history, settings } = this.parts;
		const inUse = new Set(publisher.folderPages.values());
		for (const [path, record] of Object.entries(history.publishedPages)) {
			if (inUse.has(record.pageId) && isOnServer(record, settings.confluenceBaseUrl))
				delete history.publishedPages[path];
		}
	}

	private record({ path, upload, ownLabels }: WrittenPage, publisher: StructuredPublisher): void {
		const { adaptor, history, settings } = this.parts;
		this.failures.delete(path);
		this.unchanged.delete(path);
		// Nothing in the vault backs a folder page without a landing note, so a record
		// would look like that of a deleted note.
		if (isFolderPagePath(path)) return;
		if (!adaptor.exists(path)) {
			this.fail({ path, reason: this.whyMissing(path) });
			return;
		}

		const { adfFile, labelResult } = upload;
		const pageId = String(adfFile.pageId);
		const url = pageUrl(settings.confluenceBaseUrl, pageId);
		this.published.set(path, { path, url, labelsChanged: labelResult === "updated" });
		const isComplete = this.reportDiagrams(path, adfFile.contents);
		recordPublished(history.publishedPages, path, {
			pageId,
			server: settings.confluenceBaseUrl,
			// An empty hash never matches, so the note is published again next time.
			hash: isComplete ? adaptor.getHashFor(path) : "",
			labels: ownLabels,
			parentId: publisher.parentIdOf(path),
			...(pageId === settings.confluenceParentId ? { isParentPage: true as const } : {}),
		});
	}

	/**
	 * Report the diagrams on a page that could not be drawn.
	 *
	 * @returns false when it is worth trying again.
	 */
	private reportDiagrams(path: string, page: AdfNode): boolean {
		const { adaptor, diagrams } = this.parts;
		const failures = codeBlocks(page).flatMap((source) => {
			const failure = diagrams.failures.get(source);
			return failure ? [{ source, ...failure }] : [];
		});
		for (const { source, reason } of failures) {
			adaptor.recordDiagnostic(makeDiagnostic("diagram-not-drawn", path, excerpt(source), excerpt(reason)));
		}
		return failures.every(({ isInSource }) => isInSource);
	}

	private fail(failure: RefusedNote): void {
		const { path, reason } = failure;
		console.error(`[Confluence] FAILED ${path}: ${reason}`);
		this.failures.set(path, failure);
		this.unchanged.delete(path);
		this.publishAgain(path);
	}

	/** Let the next publish write this note, though it has not changed. It keeps its record, but without the hash. */
	private publishAgain(path: string): void {
		const record = this.recordOf(path);
		if (record) record.hash = "";
	}

	/** What was published for a note on this Confluence. A record from another one is about another page. */
	private recordOf(path: string): PublishRecord | undefined {
		const { history, settings } = this.parts;
		const record = history.publishedPages[path];
		return record && isOnServer(record, settings.confluenceBaseUrl) ? record : undefined;
	}

	/** Why the publisher returned nothing for a note it was asked to publish. */
	private whyMissing(path: string): string {
		const { adaptor } = this.parts;
		if (!adaptor.exists(path)) {
			return "This note was moved or deleted during the publish. Publish again to pick up the change.";
		}
		const status = adaptor.publishStatus(path);
		return status === "published" ? "The publisher returned no result." : NOT_PUBLISHED_REASON[status];
	}

	/**
	 * Find pages whose note is gone, report or trash them as the settings say, and
	 * forget the ones that are gone.
	 */
	private async removeDeletedNotes(livePaths: string[], publisher: StructuredPublisher): Promise<CleanUp> {
		const { adaptor, client, history, settings } = this.parts;
		const tracked = Object.keys(history.publishedPages).length;
		// Nothing to publish but pages tracked is far more likely to be a wrong
		// "Folder to publish" than the deletion of every note.
		if (livePaths.length === 0 && tracked > 0) {
			const warning = `No note is published now, but ${tracked} were before. Their pages were left alone, because this looks like a wrong "Folder to publish". If it is intended, use the command "Forget what has been published to Confluence".`;
			return { orphansHandled: null, warning };
		}

		const paths = [...livePaths, ...adaptor.heldBackNotes()];
		const { kept, orphaned } = detectOrphans(history.publishedPages, {
			paths: new Set(paths),
			pageIds: new Set([...paths.flatMap((path) => adaptor.pageIdOf(path) ?? []), ...publisher.pageIds.values()]),
			parentPageId: settings.confluenceParentId,
			server: settings.confluenceBaseUrl,
			isFolderPending: (path) => {
				const folderPage = adaptor.index.folderPageAfter(path);
				return folderPage !== undefined && !publisher.folderPages.has(folderPage);
			},
		});
		const action = settings.onDeletedNote;
		const ids = [...new Set(Object.values(orphaned).map((record) => record.pageId))];
		if (ids.length === 0 || action === "off") {
			history.publishedPages = kept;
			return { orphansHandled: null };
		}

		const summary = await handleOrphanPages(ids, action, settings.maxDeletePerPublish, client);
		// Keep tracking every other page that is still there, so it is reported or tried
		// again next time.
		const gone = new Set([...summary.removed, ...summary.alreadyGone, ...summary.blogPosts]);
		history.publishedPages = {
			...kept,
			...Object.fromEntries(Object.entries(orphaned).filter(([, record]) => !gone.has(record.pageId))),
		};
		return { orphansHandled: summary };
	}
}

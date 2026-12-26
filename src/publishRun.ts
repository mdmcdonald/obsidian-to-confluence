/**
 * One publish, from the choice of notes to the clean-up after deleted ones.
 *
 * A run works on its own copy of the settings. The publish records are saved
 * after every batch, so a run that is interrupted does not start again from the
 * first note.
 */
import { MermaidRendererPlugin } from "@markdown-confluence/lib";
import type ObsidianAdaptor from "./adaptors/obsidian";
import { breather } from "./breather";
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
import { PublishSet } from "./publishSet";
import { PublishRecords, type PublishHistory } from "./publishState";
import { hasContent, rootLandingRefusal, type ParentPage } from "./rootLanding";
import type { ObsidianPluginSettings } from "./settings";
import { isWritten, StructuredPublisher, type PageResult, type WrittenPage } from "./StructuredPublisher";
import { errorText, excerpt } from "./text";

export interface PublishRunParts {
	/** As returned by `runSettings`. */
	settings: ObsidianPluginSettings;
	vault: ObsidianAdaptor;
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

	private readonly records: PublishRecords;

	constructor(private readonly parts: PublishRunParts) {
		this.records = new PublishRecords(parts.history, parts.settings.confluenceBaseUrl);
	}

	/**
	 * Publish every note, or the one at `onlyPath`.
	 *
	 * @param force publish notes that have not changed as well.
	 */
	async publish(onlyPath?: string, force = false): Promise<UploadResults> {
		const { vault, settings } = this.parts;
		const problem = publishProblem(settings);
		if (problem) throw new Error(problem);
		const { parentPage, accountId } = await this.connect();

		// Titles and link targets depend on every note, so this covers the whole
		// publish set even when one note is published.
		const refusal = settings.publishRootLanding ? rootLandingRefusal(parentPage, accountId) : undefined;
		const canWriteParent = settings.publishRootLanding && refusal === undefined;
		const notes = await PublishSet.prepare(vault, canWriteParent ? parentPage.title : undefined);
		if (refusal) notes.recordDiagnostic(makeDiagnostic("root-landing-refused", "(publish root)", refusal));
		if (vault.exclusionProblem) {
			const { setting, reason } = vault.exclusionProblem;
			throw new Error(
				`${setting}: ${reason}. Nothing was published, because the plugin cannot tell which notes to leave out.`,
			);
		}
		if (!onlyPath) {
			this.reportNotIndexed();
			this.reportOutdatedParentPage(notes, parentPage, accountId);
		}

		const owners = this.settleOwnership(notes.paths);
		const canSkip = !onlyPath && !force;
		// Folder pages that can still show the text of a landing note that is not published any more.
		// A folder page is only written along with a note below it, so those notes are not skipped.
		const outdated = new Set(this.records.leftBehind(owners).map((path) => notes.index.folderPageAfter(path)));
		const isInOutdated = (path: string) => notes.index.parentChainOf(path).some((parent) => outdated.has(parent));
		const pause = breather();
		for (const path of onlyPath ? [onlyPath] : notes.paths) {
			await pause();
			if (this.parts.isStopped()) break;
			if (canSkip && !isInOutdated(path) && (await this.isUnchanged(path, notes, owners))) this.unchanged.add(path);
			else this.due.add(path);
		}
		const publisher = this.publisherFor(notes, owners, parentPage, accountId);
		await this.publishInBatches([...this.due], publisher);
		await this.publishWaiting(publisher);
		await this.followFolders(publisher, onlyPath === undefined);

		// Only a full publish knows every live note, so only it can tell which pages
		// have lost theirs.
		let cleanUp: CleanUp = { orphansHandled: null };
		if (!onlyPath && !this.parts.isStopped()) {
			try {
				cleanUp = await this.removeDeletedNotes(publisher);
				await this.parts.saveHistory();
			} catch (error) {
				console.error("[Confluence] Could not check for pages whose note is gone:", error);
			}
		}

		return {
			published: [...this.published.values()],
			failedFiles: [...this.failures.values()].map(({ path, reason }) => ({ fileName: readablePath(path), reason })),
			renamedFiles: notes.index.renames,
			skipped: this.unchanged.size,
			diagnostics: notes.getDiagnostics(),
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
	private settleOwnership(paths: readonly string[]): Map<string, string> {
		const { vault } = this.parts;
		const pageIdOf = (path: string) => vault.pageIdOf(path);
		// Page ids from another Confluence can belong to any page on this one. Those
		// notes' pages are found by title instead.
		const foreign = this.records.notesWithForeignIds(vault.allNotes(), pageIdOf);
		for (const path of foreign) vault.foreignPageIds.add(path);
		this.records.separateReplacedNotes(pageIdOf);
		return this.records.owners([...paths, ...vault.heldBackNotes()], pageIdOf);
	}

	/** Nothing is known about these notes yet, not even whether they are to be published. */
	private reportNotIndexed(): void {
		for (const path of this.parts.vault.notIndexed()) {
			this.failures.set(path, { path, reason: NOT_PUBLISHED_REASON["not-indexed"] });
		}
	}

	/** Without a landing note, the plugin does not write the parent page. So the text of the last one stays there. */
	private reportOutdatedParentPage(notes: PublishSet, parentPage: ParentPage, accountId: string): void {
		const path = this.records.noteOnParentPage(parentPage.id);
		if (path === undefined || notes.index.rootLanding !== undefined) return;
		if (parentPage.lastEditor !== accountId || !hasContent(parentPage.body)) return;
		if (this.parts.vault.heldBackNotes().includes(path)) return;
		const detail = "Take its text off that page in Confluence.";
		notes.recordDiagnostic(makeDiagnostic("parent-page-outdated", path, parentPage.title, detail));
	}

	private publisherFor(
		notes: PublishSet,
		owners: Map<string, string>,
		parentPage: ParentPage,
		accountId: string,
	): StructuredPublisher {
		const { client, diagrams } = this.parts;
		const plugins = [new MermaidRendererPlugin(diagrams)];
		return new StructuredPublisher(notes, client, plugins, {
			parentPage,
			accountId,
			owners,
			ownedLabels: this.records.ownedLabels(),
			isTakenCareOf: (path, pageId) => {
				const record = this.records.of(path);
				return this.due.has(path) || (record?.pageId === pageId && record.hash !== "");
			},
		});
	}

	/** Whether the page this note was last published to still shows what it would show now. */
	private async isUnchanged(path: string, notes: PublishSet, owners: ReadonlyMap<string, string>): Promise<boolean> {
		const record = this.records.of(path);
		if (!record?.pageId || !record.hash) return false;
		// The page can belong to another note by now, or the author has pointed this one
		// at another page. The root landing note can still carry the id of a page of its own
		// from before, and then `owners` does not give it the parent page.
		const noteOnPage = record.isParentPage ? notes.index.rootLanding : owners.get(record.pageId);
		if (noteOnPage !== path) return false;
		// The page of a folder above it can belong to another note as well, when the landing note has
		// gone to another folder.
		const chain = notes.index.parentChainOf(path);
		const isInPlace = (record.parents ?? []).every((pageId, at) => {
			const owner = owners.get(pageId);
			return owner === undefined || owner === chain[at] || notes.index.folderPageAfter(owner) === chain[at];
		});
		if (!isInPlace) return false;
		try {
			return record.hash === (await notes.computePublishHash(path));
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
	 * and have to follow to that page, also from the folders below it.
	 *
	 * @param now publish them in this run. Otherwise the next full publish does it.
	 */
	private async followFolders(publisher: StructuredPublisher, now: boolean): Promise<void> {
		const left = publisher.notes.paths.filter((path) => {
			const before = this.records.of(path)?.parents;
			return publisher.parentIdsOf(path).some((id, at) => id && id !== before?.[at]);
		});
		for (const path of left) this.records.publishAgain(path);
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
		const { vault } = this.parts;
		const paths = batch.filter((path) => !this.published.has(path));
		try {
			const results = paths.length > 0 ? await publisher.publish(paths) : [];
			const reported = new Set(results.map(({ path }) => path));
			const missing = paths
				.filter((path) => !reported.has(path))
				.map((path) => ({ path, reason: "The publisher returned no result." }));
			for (const result of [...results, ...missing]) {
				if (!isFolderPagePath(result.path) && !vault.exists(result.path)) this.lose(result, publisher);
				else if (isWritten(result)) this.record(result, publisher);
				else this.fail(result);
			}
		} catch (error) {
			console.error("[Confluence] A batch failed:", error);
			for (const path of paths) this.fail({ path, reason: errorText(error) });
		}
		// Without a record, the page made for a note that was not written would stay when the note
		// goes. Nobody knows which labels it has got.
		for (const [path, pageId] of publisher.pageIds) {
			if (isFolderPagePath(path) || !publisher.made.has(pageId)) continue;
			if (this.records.of(path)?.pageId !== pageId) this.records.add(path, { pageId, hash: "" });
		}
		// Also landing notes that this run does not write: their page is moved all the same.
		for (const path of publisher.incomplete) this.records.publishAgain(path);
		// A folder without a landing note can take over the page of a deleted note with its
		// title. The page is in use again, so the clean-up must not find it in that note's record.
		// One that could not be written still shows that note, and is tried again.
		const inUse = [...publisher.folderPages].filter(([path]) => {
			const failure = this.failures.get(path);
			return !failure || failure.isLeftAlone;
		});
		this.records.forgetPages(new Set(inUse.map(([, pageId]) => pageId)));
		try {
			await this.parts.saveHistory();
		} catch (error) {
			console.warn("[Confluence] Could not save the publish records after a batch:", error);
		}
	}

	private record({ path, upload, ownLabels, hash }: WrittenPage, publisher: StructuredPublisher): void {
		const { settings } = this.parts;
		this.failures.delete(path);
		this.unchanged.delete(path);
		// Nothing in the vault backs a folder page without a landing note, so a record
		// would look like that of a deleted note.
		if (isFolderPagePath(path)) return;

		const { adfFile, labelResult } = upload;
		const pageId = String(adfFile.pageId);
		const url = pageUrl(settings.confluenceBaseUrl, pageId);
		this.published.set(path, { path, url, labelsChanged: labelResult === "updated" });
		const isComplete = this.reportDiagrams(path, adfFile.contents, publisher.notes);
		this.records.add(path, {
			pageId,
			// An empty hash never matches, so the note is published again next time.
			hash: isComplete ? hash : "",
			labels: ownLabels,
			parents: publisher.parentIdsOf(path).map((id) => id ?? ""),
			...(pageId === settings.confluenceParentId ? { isParentPage: true as const } : {}),
		});
	}

	/**
	 * Report the diagrams on a page that could not be drawn.
	 *
	 * @returns false when it is worth trying again.
	 */
	private reportDiagrams(path: string, page: AdfNode, notes: PublishSet): boolean {
		const { diagrams } = this.parts;
		const failures = codeBlocks(page).flatMap((source) => {
			const failure = diagrams.failures.get(source);
			return failure ? [{ source, ...failure }] : [];
		});
		for (const { source, reason } of failures) {
			notes.recordDiagnostic(makeDiagnostic("diagram-not-drawn", path, excerpt(source), excerpt(reason)));
		}
		return failures.every(({ isInSource }) => isInSource);
	}

	private fail(failure: RefusedNote): void {
		const { path, reason } = failure;
		console.error(`[Confluence] FAILED ${path}: ${reason}`);
		this.failures.set(path, failure);
		this.unchanged.delete(path);
		this.records.publishAgain(path);
	}

	/**
	 * Report a note that was moved or deleted since the publish began. If this run has written
	 * its page, record that, so that the next publish deals with the page as with that of any
	 * other such note.
	 */
	private lose(result: PageResult, publisher: StructuredPublisher): void {
		const { path } = result;
		const reason = "This note was moved or deleted during the publish. Publish again to pick up the change.";
		this.fail({ path, reason });
		// Undefined for the parent page, which is nobody's to remove.
		const pageId = publisher.pageIds.get(path);
		if (pageId !== undefined && isWritten(result)) {
			this.records.add(path, { pageId, hash: "", labels: result.ownLabels });
		}
	}

	/**
	 * Find pages whose note is gone, report or trash them as the settings say, and
	 * forget the ones that are gone.
	 */
	private async removeDeletedNotes(publisher: StructuredPublisher): Promise<CleanUp> {
		const { vault, client, settings } = this.parts;
		const { notes } = publisher;
		const tracked = this.records.size;
		// Nothing to publish but pages tracked is far more likely to be a wrong
		// "Folder to publish" than the deletion of every note.
		if (notes.paths.length === 0 && tracked > 0) {
			const warning = `No note is published now, but ${tracked} were before. Their pages were left alone, because this looks like a wrong "Folder to publish". If it is intended, use the command "Forget what has been published to Confluence".`;
			return { orphansHandled: null, warning };
		}

		// A note can have been moved since the publish began, and takes its page along.
		await vault.checkUnparsedNotes(() => undefined);
		const paths = [...notes.paths, ...vault.heldBackNotes()];
		const carriers = [...paths, ...vault.notesWithStatus("published")];
		const orphans = this.records.findOrphans({
			paths: new Set(paths),
			pageIds: new Set([...carriers.flatMap((path) => vault.pageIdOf(path) ?? []), ...publisher.pageIds.values()]),
			parentPageId: settings.confluenceParentId,
			isFolderPending: (path) => {
				const folderPage = notes.index.folderPageAfter(path);
				return folderPage !== undefined && !publisher.pageIds.has(folderPage);
			},
		});
		const action = settings.onDeletedNote;
		if (orphans.size === 0 || action === "off") {
			this.records.forgetPages(orphans);
			return { orphansHandled: null };
		}

		const summary = await handleOrphanPages([...orphans], action, settings.maxDeletePerPublish, client);
		// Keep tracking every other page that is still there, so it is reported or tried
		// again next time.
		this.records.forgetPages(new Set([...summary.removed, ...summary.alreadyGone, ...summary.blogPosts]));
		return { orphansHandled: summary };
	}
}

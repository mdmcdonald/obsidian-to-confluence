/**
 * One publish, from the choice of notes to the clean-up after deleted ones.
 *
 * A run works on its own copy of the settings. The publish records are saved
 * after every batch, so a run that is interrupted does not start again from the
 * first note.
 */
import { MermaidRendererPlugin, SettingsLoader } from "@markdown-confluence/lib";
import type ObsidianAdaptor from "./adaptors/obsidian";
import { publishProblem } from "./connection";
import type { DataCenterClient } from "./DataCenterClient";
import { folderPagePath, isFolderPagePath, readablePath } from "./folderTree";
import { makeDiagnostic } from "./diagnostics";
import type { MermaidElectronPNGRenderer } from "./MermaidElectronPNGRenderer";
import { handleOrphanPages } from "./orphanPages";
import { codeBlocks, NoteNotConverted, type AdfNode } from "./parsedPage";
import { NOT_PUBLISHED_REASON } from "./publishFilter";
import type { OrphanSummary, UploadResults } from "./publishResults";
import {
	detectOrphans,
	isOnServer,
	notesWithForeignIds,
	ownedLabels,
	pageOwners,
	recordPublished,
	separateReplacedNotes,
	type PublishRecord,
} from "./publishState";
import { rootLandingRefusal, type ParentPage } from "./rootLanding";
import type { ObsidianPluginSettings } from "./settings";
import { StructuredPublisher, type PageResult } from "./StructuredPublisher";
import { errorText, excerpt } from "./text";

/** Where the publish records are kept between runs. */
export interface PublishStore {
	records: Record<string, PublishRecord>;
	save(): Promise<void>;
}

export interface PublishRunParts {
	/** As returned by `runSettings`. */
	settings: ObsidianPluginSettings;
	adaptor: ObsidianAdaptor;
	client: DataCenterClient;
	diagrams: Pick<MermaidElectronPNGRenderer, "captureMermaidCharts" | "failures">;
	store: PublishStore;
	/** Called with a short text while the publish goes on. */
	onProgress(message: string): void;
	/** Asked before each step. A run stops after the batch it is working on. */
	isStopped(): boolean;
}

interface Failure {
	reason: string;
	/** See RefusedNote. */
	waitsFor?: string;
}

function pageUrl(baseUrl: string, pageId: string): string {
	return `${baseUrl}/pages/viewpage.action?pageId=${encodeURIComponent(pageId)}`;
}

/** Hands the run's settings to the library, whose own loader checks for Cloud credentials. */
class LibrarySettings extends SettingsLoader {
	constructor(private readonly settings: ObsidianPluginSettings) {
		super();
	}

	override loadPartial(): ObsidianPluginSettings {
		return this.settings;
	}

	override load(): ObsidianPluginSettings {
		return this.settings;
	}
}

export class PublishRun {
	private readonly results: UploadResults = {
		errorMessage: null,
		failedFiles: [],
		filesUploadResult: [],
		renamedFiles: [],
		skipped: 0,
		orphansHandled: null,
	};
	/** Note path → why it was not published. A later success removes it. */
	private readonly failures = new Map<string, Failure>();
	private readonly hashes = new Map<string, string>();
	/** Notes that cannot be read, or whose text the library cannot convert. */
	private readonly notConverted = new Set<string>();
	/** Notes whose page this run has written. */
	private readonly published = new Set<string>();
	/** The notes this run has to publish. */
	private due: ReadonlySet<string> = new Set();

	constructor(private readonly parts: PublishRunParts) {}

	/**
	 * Publish every note, or the one at `onlyPath`.
	 *
	 * @param force publish notes that have not changed as well.
	 */
	async publish(onlyPath?: string, force = false): Promise<UploadResults> {
		const { adaptor, settings, store } = this.parts;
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
		this.results.renamedFiles = adaptor.index.renames;
		if (!onlyPath) this.reportNotIndexed();

		const owners = this.settleOwnership(allPaths);
		const canSkip = !onlyPath && settings.skipUnchanged && !force;
		const due = await this.notesToPublish(onlyPath ? [onlyPath] : allPaths, canSkip ? owners : undefined);
		this.due = new Set(due);
		const publisher = this.publisherFor(owners, parentPage, accountId);
		await this.publishInBatches(due, publisher);
		await this.publishWaiting(publisher);
		await this.followFolders(allPaths, publisher, onlyPath === undefined);

		// Only a full publish knows every live note, so only it can tell which pages
		// have lost theirs.
		if (!onlyPath && !this.parts.isStopped()) {
			try {
				this.results.orphansHandled = await this.removeDeletedNotes(allPaths, publisher);
				await store.save();
			} catch (error) {
				console.error("[Confluence] Could not check for pages whose note is gone:", error);
			}
		}

		this.results.failedFiles = [...this.failures].map(([path, { reason }]) => ({
			fileName: readablePath(path),
			reason,
		}));
		this.results.diagnostics = adaptor.getDiagnostics();
		return this.results;
	}

	/** Read the parent page and the account. Without them no note can be published. */
	private async connect(): Promise<{ parentPage: ParentPage; accountId: string }> {
		const { client, settings } = this.parts;
		const { id: accountId } = await client.currentAccount();
		const id = settings.confluenceParentId;
		try {
			const expand = ["space", "version", "body.storage", "ancestors"];
			const page = await client.content.getContentById({ id, expand });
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
		const { adaptor, settings, store } = this.parts;
		const server = settings.confluenceBaseUrl;
		const pageIdOf = (path: string) => adaptor.pageIdOf(path);
		// Page ids from another Confluence can belong to any page on this one. Those
		// notes' pages are found by title instead.
		const foreign = notesWithForeignIds(adaptor.allNotes(), pageIdOf, store.records, server);
		for (const path of foreign) adaptor.foreignPageIds.add(path);
		store.records = separateReplacedNotes(store.records, pageIdOf, server);
		return pageOwners([...allPaths, ...adaptor.heldBackNotes()], pageIdOf, store.records, server);
	}

	/** Nothing is known about these notes yet, not even whether they are to be published. */
	private reportNotIndexed(): void {
		const { adaptor } = this.parts;
		for (const path of adaptor.notesWithStatus("not-indexed")) {
			if (!adaptor.needsOptIn(path)) this.failures.set(path, { reason: NOT_PUBLISHED_REASON["not-indexed"] });
		}
	}

	private publisherFor(owners: Map<string, string>, parentPage: ParentPage, accountId: string): StructuredPublisher {
		const { adaptor, client, diagrams, settings, store } = this.parts;
		const loader = new LibrarySettings(settings);
		const plugins = [new MermaidRendererPlugin(diagrams)];
		return new StructuredPublisher(adaptor, loader, client, plugins, {
			parentPage,
			accountId,
			owners,
			ownedLabels: ownedLabels(store.records, settings.confluenceBaseUrl),
			isTakenCareOf: (path, pageId) => {
				const record = store.records[path];
				return this.due.has(path) || (record?.pageId === pageId && record.hash !== "");
			},
		});
	}

	/**
	 * Hash every note, and leave out the ones whose page is up to date.
	 *
	 * @param owners given when notes may be left out.
	 */
	private async notesToPublish(paths: string[], owners?: ReadonlyMap<string, string>): Promise<string[]> {
		const due: string[] = [];
		for (const path of paths) {
			if (this.parts.isStopped()) return [];
			try {
				const hash = await this.parts.adaptor.computePublishHash(path);
				this.hashes.set(path, hash);
				if (owners && this.isUnchanged(path, hash, owners)) {
					this.results.skipped = (this.results.skipped ?? 0) + 1;
					continue;
				}
			} catch {
				// Publishing the note runs into the same problem, and reports it.
			}
			due.push(path);
		}
		return due;
	}

	/** Whether the page this note was last published to still shows what it would show now. */
	private isUnchanged(path: string, hash: string, owners: ReadonlyMap<string, string>): boolean {
		const record = this.parts.store.records[path];
		if (!record?.pageId || record.hash !== hash) return false;
		// The page can belong to another note by now, or the author has pointed this one
		// at another page. The parent page has no owner, as its id is not in any note.
		return record.isParentPage === true || owners.get(record.pageId) === path;
	}

	/**
	 * Publish the notes whose title was still held by the page of another note, when
	 * that page has its new title. That can free the title for the next one.
	 */
	private async publishWaiting(publisher: StructuredPublisher): Promise<void> {
		const { filesUploadResult } = this.results;
		let before = -1;
		while (filesUploadResult.length > before) {
			before = filesUploadResult.length;
			const wasPublished = new Set(filesUploadResult.map(({ adfFile }) => adfFile.absoluteFilePath));
			const waiting = [...this.failures].filter(([, { waitsFor }]) => waitsFor && wasPublished.has(waitsFor));
			await this.publishInBatches(
				waiting.map(([path]) => path),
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
		const { adaptor, store } = this.parts;
		const left = paths.filter((path) => {
			const record = store.records[path];
			const parentId = publisher.pageIds.get(adaptor.index.parentChainOf(path).at(-1) ?? "");
			return record?.hash && parentId !== undefined && record.parentId !== parentId;
		});
		for (const path of left) store.records[path].hash = "";
		if (!now) return;
		const skipped = left.filter((path) => !this.due.has(path));
		this.due = new Set([...this.due, ...skipped]);
		this.results.skipped = (this.results.skipped ?? 0) - skipped.length;
		await this.publishInBatches(skipped, publisher);
	}

	private async publishInBatches(paths: string[], publisher: StructuredPublisher): Promise<void> {
		const { batchDelayMs, batchSize } = this.parts.settings;
		const size = Math.max(1, batchSize || 20);
		for (let start = 0; start < paths.length; start += size) {
			if (this.parts.isStopped()) return;
			const { filesUploadResult, skipped } = this.results;
			this.parts.onProgress(
				`${start} of ${paths.length} (✓${filesUploadResult.length} ✗${this.failures.size}${skipped ? ` ⏭${skipped}` : ""})`,
			);
			await this.publishBatch(paths.slice(start, start + size), publisher);
			if (batchDelayMs > 0 && start + size < paths.length) {
				await new Promise((resolve) => setTimeout(resolve, batchDelayMs));
			}
		}
	}

	private async publishBatch(batch: string[], publisher: StructuredPublisher): Promise<void> {
		const { notConverted, published } = this;
		const paths = batch.filter((path) => !notConverted.has(path) && !published.has(path));
		const reported = new Set<string>();
		try {
			for (const result of paths.length > 0 ? await publisher.publish(paths, notConverted) : []) {
				reported.add(result.node.file.absoluteFilePath);
				this.record(result, publisher);
			}
			for (const path of paths) {
				if (!reported.has(path)) this.fail(path, { reason: this.whyMissing(path) });
			}
		} catch (error) {
			if (error instanceof NoteNotConverted && !notConverted.has(error.path)) {
				// Nothing of the batch has been sent yet, so start it again without this note.
				// One that is not due is the landing note of a folder around the others.
				notConverted.add(error.path);
				if (this.due.has(error.path)) this.fail(error.path, { reason: `Could not be converted. ${error.reason}` });
				return this.publishBatch(paths, publisher);
			}
			console.error("[Confluence] A batch failed:", error);
			for (const path of paths) this.fail(path, { reason: errorText(error) });
		}
		this.releaseFolderPages(publisher);
		try {
			await this.parts.store.save();
		} catch (error) {
			console.warn("[Confluence] Could not save the publish records after a batch:", error);
		}
	}

	/**
	 * A folder without a landing note can take over the page of a deleted note with its
	 * title. The page is in use again, so the clean-up must not find it in that note's record.
	 */
	private releaseFolderPages(publisher: StructuredPublisher): void {
		const { settings, store } = this.parts;
		const inUse = new Set(publisher.folderPages.values());
		for (const [path, record] of Object.entries(store.records)) {
			if (inUse.has(record.pageId) && isOnServer(record, settings.confluenceBaseUrl)) delete store.records[path];
		}
	}

	private record({ node, successfulUploadResult, reason, waitsFor }: PageResult, publisher: StructuredPublisher): void {
		const path = node.file.absoluteFilePath;
		if (!successfulUploadResult) {
			this.fail(path, { reason: reason ?? "The publisher gave no reason.", waitsFor });
			return;
		}
		const { adaptor, settings, store } = this.parts;
		this.failures.delete(path);
		// Nothing in the vault backs a folder page without a landing note, so a record
		// would look like that of a deleted note.
		if (isFolderPagePath(path)) return;
		if (!adaptor.exists(path)) {
			this.fail(path, { reason: this.whyMissing(path) });
			return;
		}

		const { adfFile } = successfulUploadResult;
		const pageId = String(adfFile.pageId);
		adfFile.pageUrl = pageUrl(settings.confluenceBaseUrl, pageId);
		this.published.add(path);
		this.results.filesUploadResult.push(successfulUploadResult);
		const isComplete = this.reportDiagrams(path, adfFile.contents) && !publisher.incomplete.has(path);
		recordPublished(store.records, path, {
			pageId,
			server: settings.confluenceBaseUrl,
			// An empty hash never matches, so the note is published again next time.
			hash: isComplete ? (this.hashes.get(path) ?? "") : "",
			labels: adaptor.getLabelsFor(path),
			parentId: publisher.pageIds.get(adaptor.index.parentChainOf(path).at(-1) ?? ""),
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

	/** A failed note keeps its record but loses its hash, so that the next publish tries it again. */
	private fail(path: string, failure: Failure): void {
		console.error(`[Confluence] FAILED ${path}: ${failure.reason}`);
		this.failures.set(path, failure);
		const record = this.parts.store.records[path];
		if (record) record.hash = "";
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
	private async removeDeletedNotes(livePaths: string[], publisher: StructuredPublisher): Promise<OrphanSummary | null> {
		const { adaptor, client, settings, store } = this.parts;
		const tracked = Object.keys(store.records).length;
		// Nothing to publish but pages tracked is far more likely to be a wrong
		// "Folder to publish" than the deletion of every note.
		if (livePaths.length === 0 && tracked > 0) {
			this.results.warning = `No note is published now, but ${tracked} were before. Their pages were left alone, because this looks like a wrong "Folder to publish". If it is intended, use "Reset publish cache".`;
			return null;
		}

		const paths = [...livePaths, ...adaptor.heldBackNotes()];
		const { kept, orphaned } = detectOrphans(store.records, {
			paths: new Set(paths),
			pageIds: new Set([...paths.flatMap((path) => adaptor.pageIdOf(path) ?? []), ...publisher.pageIds.values()]),
			parentPageId: settings.confluenceParentId,
			server: settings.confluenceBaseUrl,
			isFolderPending: (path) => {
				const title = adaptor.index.titleOfFolderWithoutLanding(path);
				return title !== undefined && !publisher.folderPages.has(folderPagePath(title));
			},
		});
		const action = settings.onDeletedNote;
		const ids = [...new Set(Object.values(orphaned).map((record) => record.pageId))];
		if (ids.length === 0 || action === "off") {
			store.records = kept;
			return null;
		}

		const summary = await handleOrphanPages(ids, action, settings.maxDeletePerPublish, client);
		// Keep tracking every page that is still there, so it is reported or tried
		// again next time.
		const gone = new Set([...summary.removed, ...summary.alreadyGone]);
		store.records = {
			...kept,
			...Object.fromEntries(Object.entries(orphaned).filter(([, record]) => !gone.has(record.pageId))),
		};
		return summary;
	}
}

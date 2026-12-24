/**
 * One publish, from the choice of notes to the clean-up after deleted ones.
 *
 * A run works on its own copy of the settings. The publish records are saved
 * after every batch, so a run that is interrupted does not start again from the
 * first note.
 */
import { MermaidRendererPlugin, SettingsLoader, type LoaderAdaptor } from "@markdown-confluence/lib";
import type ObsidianAdaptor from "./adaptors/obsidian";
import { publishProblem } from "./connection";
import type { DataCenterClient } from "./DataCenterClient";
import { readablePath } from "./folderTree";
import { makeDiagnostic } from "./linkDiagnostics";
import type { MermaidElectronPNGRenderer } from "./MermaidElectronPNGRenderer";
import { handleOrphanPages } from "./orphanPages";
import { codeBlocks, NoteNotConverted, type AdfNode } from "./parsedPage";
import { NOT_PUBLISHED_REASON } from "./publishFilter";
import type { OrphanSummary, UploadResults } from "./publishResults";
import { detectOrphans, isOnServer, ownedLabels, pageOwners, type PublishRecord } from "./publishState";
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
	adaptor: ObsidianAdaptor & LoaderAdaptor;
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
	/** The notes this run has to publish. */
	private due: ReadonlySet<string> = new Set();
	/** Title → id of every page this run wrote, folder pages included. */
	private readonly pageIdByTitle = new Map<string, string>();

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
		this.ignoreForeignPageIds();

		// Titles and link targets depend on every note, so this covers the whole
		// publish set even when one note is published.
		const refusal = settings.publishRootLanding ? rootLandingRefusal(parentPage, accountId) : undefined;
		const canWriteParent = settings.publishRootLanding && refusal === undefined;
		const allPaths = await adaptor.computePublishContext(canWriteParent ? parentPage.title : undefined);
		if (refusal) adaptor.recordDiagnostic(makeDiagnostic("root-landing-refused", "(publish root)", refusal));
		if (!onlyPath && adaptor.exclusionProblem) {
			const { setting, reason } = adaptor.exclusionProblem;
			throw new Error(
				`${setting}: ${reason}. Nothing was published, because notes that should be left out would have been published too.`,
			);
		}
		this.results.renamedFiles = adaptor.getTitleRenames();

		const canSkip = !onlyPath && settings.skipUnchanged && !force;
		const due = await this.notesToPublish(onlyPath ? [onlyPath] : allPaths, canSkip);
		this.due = new Set(due);
		const publisher = this.publisherFor(allPaths, parentPage, accountId);
		await this.publishInBatches(due, publisher);

		// A note whose title was still held by another note's page can go ahead once
		// that page has its new title.
		const wasPublished = new Set(this.results.filesUploadResult.map(({ adfFile }) => adfFile.absoluteFilePath));
		const waiting = [...this.failures].filter(([, { waitsFor }]) => waitsFor && wasPublished.has(waitsFor));
		await this.publishInBatches(
			waiting.map(([path]) => path),
			publisher,
		);

		// Only a full publish knows every live note, so only it can tell which pages
		// have lost theirs.
		if (!onlyPath && !this.parts.isStopped()) {
			try {
				this.results.orphansHandled = await this.removeDeletedNotes(allPaths);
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
			const page = await client.content.getContentById({ id, expand: ["space", "version", "body.storage"] });
			if (!page.space?.key) throw new Error("Confluence did not say which space it is in.");
			const parentPage = {
				id: String(page.id),
				title: page.title ?? "",
				spaceKey: page.space.key,
				version: page.version?.number ?? 1,
				body: page.body?.storage?.value ?? "",
				lastEditor: page.version?.by?.accountId,
			};
			return { parentPage, accountId };
		} catch (error) {
			throw new Error(`Could not read the parent page (${id}). ${errorText(error)}`);
		}
	}

	/**
	 * Page ids from another Confluence mean nothing on this one, where they can
	 * belong to any page. Find those notes' pages by title instead.
	 */
	private ignoreForeignPageIds(): void {
		const { adaptor, settings, store } = this.parts;
		for (const [path, record] of Object.entries(store.records)) {
			if (isOnServer(record, settings.confluenceBaseUrl) || adaptor.pageIdOf(path) !== record.pageId) continue;
			adaptor.foreignPageIds.add(path);
		}
	}

	private publisherFor(allPaths: string[], parentPage: ParentPage, accountId: string): StructuredPublisher {
		const { adaptor, client, diagrams, settings, store } = this.parts;
		const loader = new LibrarySettings(settings);
		const plugins = [new MermaidRendererPlugin(diagrams)];
		// A note that cannot be read just now still has its page.
		const holders = [...allPaths, ...adaptor.notesWithStatus("not-indexed", "unreadable")];
		return new StructuredPublisher(adaptor, loader, client, plugins, {
			parentPage,
			accountId,
			owners: pageOwners(holders, (path) => adaptor.pageIdOf(path), store.records, settings.confluenceBaseUrl),
			ownedLabels: ownedLabels(store.records),
			isTakenCareOf: (path) => this.due.has(path) || Boolean(store.records[path]?.hash),
		});
	}

	/** Hash every note, and leave out the ones whose page is up to date. */
	private async notesToPublish(paths: string[], canSkip: boolean): Promise<string[]> {
		const due: string[] = [];
		for (const path of paths) {
			if (this.parts.isStopped()) return [];
			try {
				const hash = await this.parts.adaptor.computePublishHash(path);
				this.hashes.set(path, hash);
				if (canSkip && this.isUnchanged(path, hash)) {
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
	private isUnchanged(path: string, hash: string): boolean {
		const record = this.parts.store.records[path];
		if (!record?.pageId || record.hash !== hash) return false;
		// The author pointed the note at another page. The parent page's id is never
		// written into the note.
		const pageId = this.parts.adaptor.pageIdOf(path);
		return pageId === undefined || pageId === record.pageId || record.isParentPage === true;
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
		const { adaptor, store } = this.parts;
		const paths = batch.filter((path) => !adaptor.notConverted.has(path));
		adaptor.batchFilter = new Set(paths);
		const reported = new Set<string>();
		try {
			for (const result of paths.length > 0 ? await publisher.publish() : []) {
				reported.add(result.node.file.absoluteFilePath);
				this.record(result, publisher);
			}
			for (const path of paths) {
				if (!reported.has(path)) this.fail(path, { reason: this.whyMissing(path) });
			}
		} catch (error) {
			if (error instanceof NoteNotConverted && this.due.has(error.path) && !adaptor.notConverted.has(error.path)) {
				// Nothing of the batch has been sent yet, so start it again without this note.
				adaptor.notConverted.add(error.path);
				this.fail(error.path, { reason: `Could not be converted. ${error.reason}` });
				return this.publishBatch(paths, publisher);
			}
			console.error("[Confluence] A batch failed:", error);
			for (const path of paths) this.fail(path, { reason: errorText(error) });
		} finally {
			adaptor.batchFilter = undefined;
		}
		try {
			await store.save();
		} catch (error) {
			console.warn("[Confluence] Could not save the publish records after a batch:", error);
		}
	}

	private record({ node, successfulUploadResult, reason, waitsFor }: PageResult, publisher: StructuredPublisher): void {
		const path = node.file.absoluteFilePath;
		if (!successfulUploadResult) {
			this.fail(path, { reason: reason ?? "The publisher gave no reason.", waitsFor });
			return;
		}
		const { adaptor, settings, store } = this.parts;
		const { adfFile } = successfulUploadResult;
		const pageId = String(adfFile.pageId);
		this.pageIdByTitle.set(adfFile.pageTitle, pageId);
		// Folder pages without a landing note have a made-up path. Nothing in the
		// vault backs them, so a record would look like a deleted note.
		if (!adaptor.exists(path)) return;

		adfFile.pageUrl = pageUrl(settings.confluenceBaseUrl, pageId);
		this.failures.delete(path);
		this.results.filesUploadResult.push(successfulUploadResult);
		const isComplete = this.reportDiagrams(path, adfFile.contents) && !publisher.incomplete.has(path);
		store.records[path] = {
			pageId,
			server: settings.confluenceBaseUrl,
			// An empty hash never matches, so the note is published again next time.
			hash: isComplete ? (this.hashes.get(path) ?? "") : "",
			labels: adaptor.getLabelsFor(path),
			...(pageId === settings.confluenceParentId ? { isParentPage: true as const } : {}),
		};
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
	private async removeDeletedNotes(livePaths: string[]): Promise<OrphanSummary | null> {
		const { adaptor, client, settings, store } = this.parts;
		const tracked = Object.keys(store.records).length;
		// Nothing to publish but pages tracked is far more likely to be a wrong
		// "Folder to publish" than the deletion of every note.
		if (livePaths.length === 0 && tracked > 0) {
			this.results.warning = `No note is published now, but ${tracked} were before. Their pages were left alone, because this looks like a wrong "Folder to publish". If it is intended, use "Reset publish cache".`;
			return null;
		}

		// Nobody chose to unpublish these, so their pages are left alone.
		const undecided = adaptor.notesWithStatus("out-of-scope", "not-indexed", "unreadable");
		const paths = [...livePaths, ...undecided];
		const { kept, orphaned } = detectOrphans(store.records, {
			paths: new Set(paths),
			pageIds: new Set(paths.map((path) => adaptor.pageIdOf(path)).filter((id) => id !== undefined)),
			parentPageId: settings.confluenceParentId,
			server: settings.confluenceBaseUrl,
			folderPageId: (path) => {
				const title = adaptor.titleOfFolderWithoutLanding(path);
				return title === undefined ? undefined : (this.pageIdByTitle.get(title) ?? null);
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

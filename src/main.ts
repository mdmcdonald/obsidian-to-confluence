import { Plugin, Notice, MarkdownView, Workspace, TFile } from "obsidian";
import { Publisher, ConfluencePageConfig, MermaidRendererPlugin, UploadAdfFileResult } from "@markdown-confluence/lib";
import { MermaidElectronPNGRenderer } from "./MermaidElectronPNGRenderer";
import { ConfluenceSettingTab } from "./ConfluenceSettingTab";
import ObsidianAdaptor, { dryRunReportPath } from "./adaptors/obsidian";
import { detectOrphans } from "./publishState";
import { handleOrphanPages } from "./orphanPages";
import { CompletedModal } from "./CompletedModal";
import { ObsidianConfluenceClient } from "./MyBaseClient";
import { StructuredPublisher, ROOT_MANAGED_PROPERTY, mayWriteRootLanding } from "./StructuredPublisher";
import { DataCenterSettingsLoader } from "./DataCenterSettingsLoader";
import { NOT_PUBLISHED_REASON } from "./publishFilter";
import { FailedFile, OrphanSummary, UploadResults } from "./publishResults";
import { makeDiagnostic, summariseDiagnostics } from "./linkDiagnostics";
import { settingsFrom, type ObsidianPluginSettings } from "./settings";
import { formatDryRunReport, type DryRunInput, type DryRunResult } from "./dryRun";
import {
	ConfluencePerPageForm,
	ConfluencePerPageUIValues,
	mapFrontmatterToConfluencePerPageUIValues,
} from "./ConfluencePerPageForm";

interface BatchResult {
	successes: UploadAdfFileResult[];
	failures: FailedFile[];
}

function humanizeMillis(ms: number): string {
	const s = Math.floor(ms / 1000);
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m`;
	const h = Math.floor(m / 60);
	if (h < 24) return `${h}h`;
	const d = Math.floor(h / 24);
	return `${d}d`;
}

function dataCenterPageUrl(baseUrl: string, pageId: string): string {
	return `${baseUrl.trim().replace(/\/+$/, "")}/pages/viewpage.action?pageId=${encodeURIComponent(pageId)}`;
}

export default class ConfluencePlugin extends Plugin {
	settings!: ObsidianPluginSettings;
	private isSyncing = false;
	workspace!: Workspace;
	publisher!: Publisher;
	adaptor!: ObsidianAdaptor;
	private statusBarEl: HTMLElement | null = null;

	activeLeafPath(workspace: Workspace) {
		const activeView = workspace.getActiveViewOfType(MarkdownView);
		if (activeView && activeView.file) {
			console.log("Active file path:", activeView.file.path);
			return activeView.file.path;
		}
		console.log("No active markdown file found");
		return undefined;
	}

	getConfluenceClient(): ObsidianConfluenceClient {
		const authentication = this.settings.usePersonalAccessToken
			? { bearer: this.settings.accessToken }
			: {
					basic: {
						username: this.settings.atlassianUserName,
						password: this.settings.atlassianPassword,
					},
				};

		return new ObsidianConfluenceClient({
			host: this.settings.confluenceBaseUrl.trim().replace(/\/+$/, ""),

			authentication: authentication as any,
			debugLogging: this.settings.debugLogging,
			latexRendering: this.settings.latexRendering,
			retryMax: this.settings.retryMax,
			retryBaseMs: this.settings.retryBaseMs,
			requestTimeoutMs: this.settings.requestTimeoutMs,
			middlewares: {
				onError(e) {
					console.error("Confluence API Error:", e);
					if (
						e &&
						typeof e === "object" &&
						"response" in e &&
						e.response &&
						typeof e.response === "object" &&
						"data" in e.response
					) {
						(e as { message?: string }).message =
							typeof e.response.data === "string" ? e.response.data : JSON.stringify(e.response.data);
					}
				},
				onResponse: (data: unknown) => {
					polyfillRecursive(data);
					return data;
				},
			},
		});
	}

	async init() {
		await this.loadSettings();
		const { vault, metadataCache, workspace } = this.app;
		this.workspace = workspace;
		this.adaptor = new ObsidianAdaptor(vault, metadataCache, this.settings, this.app);
		// So the enable and disable commands know the rules before the first
		// publish. The list file is only readable once the vault has loaded.
		workspace.onLayoutReady(() => void this.adaptor.loadExclusionRules());

		const mermaidRenderer = new MermaidElectronPNGRenderer(this.settings.mermaidQuality, this);
		const mermaidPlugin = new MermaidRendererPlugin(mermaidRenderer);

		console.log(
			`[Confluence] Initializing client for ${this.settings.confluenceBaseUrl} (user: ${this.settings.atlassianUserName || "(PAT)"})`,
		);

		const confluenceClient = this.getConfluenceClient();

		// Empty folder means vault root. Keep the loader's normalization isolated
		// from the persisted settings object.
		const loaderSettings = {
			...this.settings,
			folderToPublish: this.settings.folderToPublish || "/",
		};
		const settingsLoader = new DataCenterSettingsLoader(loaderSettings);
		this.publisher = this.settings.preserveFolderStructure
			? new StructuredPublisher(this.adaptor, settingsLoader, confluenceClient, [mermaidPlugin])
			: new Publisher(this.adaptor, settingsLoader, confluenceClient, [mermaidPlugin]);
	}

	/**
	 * F7 safety check, run ONCE per publish before any write: may the configured
	 * parent page's body be replaced by the publish root's landing file?
	 *
	 * Permitted only when the page is empty, when the publishing account was its
	 * last editor, or when a previous run already claimed it with the
	 * `connie-managed-root` content property. Anything else is refused and the
	 * landing file publishes as an ordinary child page, as it does today.
	 *
	 * @returns the parent page's title when it may be written, else why not.
	 */
	private async prepareRootLanding(): Promise<{ parentPageTitle?: string; refusal?: string }> {
		if (!this.settings.publishRootLanding) return {};
		const client = this.getConfluenceClient();
		const id = this.settings.confluenceParentId;
		try {
			const parent: any = await client.content.getContentById({
				id,
				expand: ["body.storage", "version", "history"],
			});
			let hasManagedProperty = false;
			try {
				await (client as any).sendRequest({
					url: `/api/content/${id}/property/${ROOT_MANAGED_PROPERTY}`,
					method: "GET",
				});
				hasManagedProperty = true;
			} catch {
				hasManagedProperty = false; // 404 → never claimed by this plugin
			}
			let myAccountId: string | undefined;
			try {
				myAccountId = (await client.users.getCurrentUser())?.accountId;
			} catch {
				myAccountId = undefined;
			}
			const decision = mayWriteRootLanding({
				bodyText: typeof parent?.body?.storage?.value === "string" ? parent.body.storage.value : "",
				lastUpdatedBy: parent?.version?.by?.accountId,
				createdBy: parent?.history?.createdBy?.accountId,
				myAccountId,
				hasManagedProperty,
			});
			return decision.allowed ? { parentPageTitle: parent?.title } : { refusal: decision.reason };
		} catch (e) {
			console.warn("[Confluence] Could not evaluate the parent page for root-landing promotion:", e);
			return {};
		}
	}

	/**
	 * Record how one batch went and save at once, so an interrupted run does not
	 * start again from the first page. A failed note keeps its record but loses its
	 * hash, so the next publish tries it again even if the note has not changed.
	 */
	private async checkpointBatch({ successes, failures }: BatchResult, hashByPath: Map<string, string>): Promise<void> {
		const parentPageId = this.settings.confluenceParentId.trim();
		for (const { fileName } of failures) {
			const record = this.settings.publishedPages[fileName];
			if (record) record.hash = "";
		}
		for (const { adfFile } of successes) {
			const { absoluteFilePath: path, pageId } = adfFile;
			// Folder pages without a landing note have a made-up path. Nothing in
			// the vault backs them, so a record would look like a deleted note.
			if (!pageId || !(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) continue;
			this.settings.publishedPages[path] = {
				pageId: String(pageId),
				// No hash when this publish only rewrote the page as another note's
				// folder. An empty hash never matches, so the note is republished.
				hash: hashByPath.get(path) ?? this.settings.publishedPages[path]?.hash ?? "",
				labels: this.adaptor.getLabelsFor(path),
				...(String(pageId) === parentPageId ? { isParentPage: true as const } : {}),
			};
		}
		try {
			await this.saveData(this.settings);
		} catch (e) {
			console.warn("[Confluence] Could not checkpoint publish state after a batch:", e);
		}
	}

	/**
	 * Publish a single batch of files. Restricts the adaptor's view to just
	 * these files so the library's tree-resolution + publish phases don't
	 * fan out across the entire vault.
	 */
	private async publishBatch(batchPaths: string[]): Promise<BatchResult> {
		this.adaptor.batchFilter = new Set(batchPaths);
		try {
			const adrFiles = await this.publisher.publish();

			// Build a context-path-safe Data Center view URL from the resolved page ID
			// rather than rewriting a Cloud-specific `/wiki/spaces/` path.
			for (const result of adrFiles) {
				const uploadedFile = result.successfulUploadResult?.adfFile as
					| { pageId?: string; pageUrl?: string }
					| undefined;
				const nodeFile = result.node?.file as { pageId?: string; pageUrl?: string } | undefined;
				const pageId = uploadedFile?.pageId ?? nodeFile?.pageId;
				if (pageId) {
					const pageUrl = dataCenterPageUrl(this.settings.confluenceBaseUrl, String(pageId));
					if (uploadedFile) uploadedFile.pageUrl = pageUrl;
					if (nodeFile) nodeFile.pageUrl = pageUrl;
				}
			}

			const successes: UploadAdfFileResult[] = [];
			const failures: FailedFile[] = [];
			for (const element of adrFiles) {
				if (element.successfulUploadResult) {
					successes.push(element.successfulUploadResult);
					continue;
				}
				const { absoluteFilePath } = element.node.file;
				let reason = element.reason ?? "No Reason Provided";
				if (reason.includes("last updated by another user")) {
					reason += "\n\nCheck that this account is the one that should own these pages.";
				}
				console.error(`[Confluence] FAILED ${absoluteFilePath}: ${reason}`);
				failures.push({ fileName: absoluteFilePath, reason });
			}
			const handled = new Set([
				...successes.map(({ adfFile }) => adfFile.absoluteFilePath),
				...failures.map(({ fileName }) => fileName),
			]);
			for (const path of batchPaths) {
				if (handled.has(path)) continue;
				const status = this.adaptor.publishStatus(path);
				const reason = status === "published" ? "The publisher returned no result." : NOT_PUBLISHED_REASON[status];
				failures.push({ fileName: path, reason });
			}
			return { successes, failures };
		} catch (error) {
			console.error("[Confluence] A batch failed:", error);
			const reason = extractErrorMessage(error);
			return { successes: [], failures: batchPaths.map((fileName) => ({ fileName, reason })) };
		} finally {
			this.adaptor.batchFilter = undefined;
		}
	}

	/**
	 * F6 — "Check Confluence links and titles".
	 *
	 * Runs the whole publish pipeline up to but not including the network:
	 * resolves the publish set, every page and folder title, and every link,
	 * then writes what it found into one markdown note in the vault. Nothing is
	 * uploaded, no frontmatter is written, and no Confluence credentials are
	 * needed — this is the pass an author works through before a bulk publish.
	 *
	 * Exposed as a plugin method (not just a command) so a harness can drive it.
	 */
	async runDryRun(): Promise<DryRunResult> {
		// Whether the root landing note may be written into the parent page takes the
		// network to decide, and the dry run is deliberately offline.
		const paths = await this.adaptor.computePublishContext();

		// Rendering each page is what produces the link diagnostics, the derived
		// label set and the attachment list; a page that fails to render is a
		// finding in its own right rather than a reason to abandon the report.
		for (const path of paths) {
			try {
				await this.adaptor.loadMarkdownFile(path);
			} catch (e) {
				console.warn(`[Confluence] Dry run could not render ${path}:`, e);
			}
		}

		const folderTitles = this.adaptor.getFolderTitles();
		const exclusions = this.adaptor.getExclusions();
		const derived = this.adaptor.getAllDerivedLabels();
		const dropped = this.adaptor.getDroppedLabelCounts();

		const input: DryRunInput = {
			folderToPublish: this.settings.folderToPublish || "(vault root)",
			generatedAt: new Date().toISOString(),
			counts: {
				publishablePages: paths.length,
				folderPages: folderTitles.length,
				excludedByGlob: exclusions.excluded,
				excludedByFrontmatter: exclusions.optedOut,
			},
			overruledExclusions: exclusions.overruled,
			renames: this.adaptor.getTitleRenames(),
			landingConflicts: this.adaptor.getLandingConflicts(),
			folderTitles,
			diagnostics: this.adaptor.getDiagnostics(),
			labels: {
				distinct: derived.size,
				dropped: [...dropped.entries()]
					.map(([label, count]) => ({ label, count }))
					.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
				top: [...derived.entries()]
					.map(([label, count]) => ({ label, count }))
					.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
					.slice(0, 30),
			},
		};

		const report = formatDryRunReport(input);
		const reportPath = await this.writeDryRunReport(report);
		return { ...input, report, reportPath };
	}

	/**
	 * Write the dry-run report into the vault and open it. Returns the path it
	 * landed at, or "" when the write failed — a report we could not save is
	 * still returned in memory rather than lost.
	 */
	private async writeDryRunReport(report: string): Promise<string> {
		const path = dryRunReportPath(this.settings.dryRunReportPath);
		try {
			const existing = this.app.vault.getAbstractFileByPath(path);
			if (existing instanceof TFile) {
				await this.app.vault.modify(existing, report);
			} else {
				const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
				if (folder && !this.app.vault.getAbstractFileByPath(folder)) {
					await this.app.vault.createFolder(folder);
				}
				await this.app.vault.create(path, report);
			}
			const file = this.app.vault.getAbstractFileByPath(path);
			if (file instanceof TFile) await this.app.workspace.getLeaf(true).openFile(file);
			return path;
		} catch (e) {
			console.error("[Confluence] Could not write the dry-run report:", e);
			new Notice(`Confluence check: could not write ${path} — see the console.`);
			return "";
		}
	}

	async doPublish(publishFilter?: string, force = false): Promise<UploadResults> {
		const fullPublish = !publishFilter;
		console.log(`[Confluence] === Publish start (filter: ${publishFilter ?? "(all)"}${force ? ", force" : ""}) ===`);

		// Titles and link targets depend on every note, so this covers the whole
		// publish set even when one note is published.
		const { parentPageTitle, refusal } = await this.prepareRootLanding();
		const allPaths = await this.adaptor.computePublishContext(parentPageTitle);
		if (refusal) {
			this.adaptor.recordDiagnostic(makeDiagnostic("root-landing-refused", "(publish root)", refusal));
		}
		if (fullPublish && this.adaptor.exclusionListProblem) {
			throw new Error(
				`${this.adaptor.exclusionListProblem}. Nothing was published, because the notes it excludes would have been published too.`,
			);
		}
		const paths = publishFilter ? [publishFilter] : allPaths;

		// F8: tell the publisher which labels IT applied last time, so a republish
		// only ever removes plugin-owned labels and restores anyone else's.
		if (this.publisher instanceof StructuredPublisher) {
			this.publisher.previousOwnedLabels = new Map(
				Object.entries(this.settings.publishedPages).map(([path, rec]) => [path, rec.labels ?? []]),
			);
			// Title lookups are cached for the length of one publish only.
			this.publisher.resetTitlePreflight();
			// Which note each known page came from, so a title that resolves to
			// ANOTHER note's page is refused instead of silently overwriting it.
			// A note that no longer exists owns nothing.
			this.publisher.pageOwners = new Map(
				Object.entries(this.settings.publishedPages)
					.filter(([path, rec]) => !!rec.pageId && this.app.vault.getAbstractFileByPath(path) instanceof TFile)
					.map(([path, rec]) => [String(rec.pageId), path]),
			);
		}

		const aggregate: UploadResults = {
			errorMessage: null,
			failedFiles: [],
			filesUploadResult: [],
			renamedFiles: this.adaptor.getTitleRenames(),
			skipped: 0,
			orphansHandled: null,
		};

		// Skip-unchanged: hash each candidate's rendered content and skip those
		// matching the last publish. Only applies to a full publish — an explicit
		// single-file publish always goes through. The hash is still computed so
		// it can be stored after publishing.
		const hashByPath = new Map<string, string>();
		const publishPaths: string[] = [];
		let skipped = 0;
		const canSkip = fullPublish && this.settings.skipUnchanged && !force;
		for (const path of paths) {
			let hash: string;
			try {
				hash = await this.adaptor.computePublishHash(path);
			} catch {
				publishPaths.push(path); // can't hash → let the real publish surface the error
				continue;
			}
			hashByPath.set(path, hash);
			if (canSkip && this.isUnchanged(path, hash)) {
				skipped++;
			} else {
				publishPaths.push(path);
			}
		}
		aggregate.skipped = skipped;

		const batchSize = Math.max(1, this.settings.batchSize || 20);
		const batches: string[][] = [];
		for (let i = 0; i < publishPaths.length; i += batchSize) {
			batches.push(publishPaths.slice(i, i + batchSize));
		}

		console.log(
			`[Confluence] ${publishPaths.length} to publish, ${skipped} unchanged, in ${batches.length} batch(es) of ${batchSize}`,
		);

		// Note: we do NOT early-return when there is nothing to publish — on a
		// full publish, reconciliation still runs so deletions are detected even
		// if every note is unchanged (skipped) or all notes were removed.

		const notice = new Notice("Publishing to Confluence…", 0);
		const renderProgress = (batchIdx: number) => {
			const done = Math.min(batchIdx * batchSize, publishPaths.length);
			const msg = `Batch ${batchIdx}/${batches.length} — ${done}/${publishPaths.length} (✓${aggregate.filesUploadResult.length} ✗${aggregate.failedFiles.length}${skipped ? ` ⏭${skipped}` : ""})`;
			notice.setMessage(`Publishing to Confluence\n${msg}`);
			this.refreshStatusBar(`Confluence: ${msg}`);
		};

		try {
			for (let i = 0; i < batches.length; i++) {
				renderProgress(i + 1);
				const result = await this.publishBatch(batches[i]);
				aggregate.filesUploadResult.push(...result.successes);
				aggregate.failedFiles.push(...result.failures);
				await this.checkpointBatch(result, hashByPath);
				if (this.settings.batchDelayMs > 0 && i < batches.length - 1) {
					await new Promise((r) => setTimeout(r, this.settings.batchDelayMs));
				}
			}
			// Only a full publish knows every live note, so only it can tell which
			// pages have lost theirs.
			if (fullPublish) {
				try {
					aggregate.orphansHandled = await this.reconcileDeletedNotes(paths, aggregate.filesUploadResult);
				} catch (e) {
					console.error("[Confluence] Could not check for pages whose note is gone:", e);
				}
			}
		} finally {
			const diagnostics = this.adaptor.getDiagnostics();
			aggregate.diagnostics = diagnostics;
			aggregate.diagnosticSummary = summariseDiagnostics(diagnostics);
			const orph = aggregate.orphansHandled;
			const orphMsg = orph?.removed.length ? `  🗑${orph.removed.length}` : "";
			notice.hide();
			new Notice(
				`Confluence publish done — ✓${aggregate.filesUploadResult.length} ✗${aggregate.failedFiles.length}${skipped ? ` ⏭${skipped}` : ""}${orphMsg}`,
				3000,
			);
			await this.persistPublishState(aggregate.filesUploadResult.length, aggregate.failedFiles.length);
		}

		console.log(
			`[Confluence] === Publish Complete: ${aggregate.filesUploadResult.length} ok, ${aggregate.failedFiles.length} failed, ${skipped} skipped ===`,
		);
		return aggregate;
	}

	/** Whether the page this note was last published to still shows what it would show now. */
	private isUnchanged(path: string, hash: string): boolean {
		const record = this.settings.publishedPages[path];
		if (!record?.pageId || record.hash !== hash) return false;
		// The author pointed the note at another page. The parent page's id is never
		// written into the note.
		const pageId = this.adaptor.pageIdOf(path);
		return pageId === undefined || pageId === record.pageId || record.isParentPage === true;
	}

	/**
	 * Find pages whose source note is gone, report or trash them as the settings
	 * say, and forget the ones that are gone. `livePaths` is the whole publish set,
	 * and `written` is every page this publish wrote.
	 */
	private async reconcileDeletedNotes(
		livePaths: string[],
		written: UploadAdfFileResult[],
	): Promise<OrphanSummary | null> {
		const records = this.settings.publishedPages;
		const trackedCount = Object.keys(records).length;
		// Nothing publishable but pages tracked is far more likely to be a wrong
		// "Folder to publish" than the deletion of every note.
		if (livePaths.length === 0 && trackedCount > 0) {
			console.warn(
				`[Confluence] 0 publishable notes found but ${trackedCount} page(s) tracked — skipping deletion. Check "Folder to publish"; use "Reset publish cache" if this is intentional.`,
			);
			new Notice("Confluence: 0 publishable notes — skipping deletion (likely misconfiguration).");
			return null;
		}

		const pageIdByTitle = new Map(written.map(({ adfFile }) => [adfFile.pageTitle, String(adfFile.pageId)]));
		const undecided = this.adaptor.getUndecidedFilePaths();
		const { kept, orphaned } = detectOrphans(records, {
			paths: new Set([...livePaths, ...undecided]),
			pageIds: this.adaptor.getPageIds([...livePaths, ...undecided]),
			parentPageId: this.settings.confluenceParentId.trim(),
			folderPageId: (path) => {
				const title = this.adaptor.titleOfFolderWithoutLanding(path);
				return title === undefined ? undefined : (pageIdByTitle.get(title) ?? null);
			},
		});
		const action = this.settings.onDeletedNote;
		const ids = [...new Set(Object.values(orphaned).map((record) => record.pageId))];
		if (ids.length === 0 || action === "off") {
			if (ids.length > 0) console.log(`[Confluence] ${ids.length} orphaned page(s) detected; deletion is off.`);
			this.settings.publishedPages = kept;
			return null;
		}

		const summary = await handleOrphanPages(ids, action, this.settings.maxDeletePerPublish, this.getConfluenceClient());
		// Keep tracking every page that is still there, so it is reported or
		// tried again next time.
		const gone = new Set([...summary.removed, ...summary.alreadyGone]);
		this.settings.publishedPages = {
			...kept,
			...Object.fromEntries(Object.entries(orphaned).filter(([, record]) => !gone.has(record.pageId))),
		};
		return summary;
	}

	private setupStatusBar(): void {
		this.statusBarEl = this.addStatusBarItem();
		this.statusBarEl.addClass("confluence-status-bar");
		this.statusBarEl.style.cursor = "pointer";
		this.statusBarEl.setAttribute("aria-label", "Click to publish current file to Confluence");
		this.statusBarEl.addEventListener("click", () => this.publishCurrentFromStatusBar());
		this.refreshStatusBar();
		// Refresh "X min ago" once a minute so the relative time stays current.
		this.registerInterval(window.setInterval(() => this.refreshStatusBar(), 60_000));
	}

	private refreshStatusBar(override?: string): void {
		if (!this.statusBarEl) return;
		if (override !== undefined) {
			this.statusBarEl.setText(override);
			return;
		}
		const last = this.settings.lastPublishedAt;
		if (!last) {
			this.statusBarEl.setText("Confluence: never published");
			return;
		}
		const ago = humanizeMillis(Date.now() - last);
		const failed = this.settings.lastPublishFailed ?? 0;
		const succeeded = this.settings.lastPublishSucceeded ?? 0;
		const summary = failed > 0 ? `✗ ${failed} failed (${succeeded} ok)` : `✓ ${succeeded} ok`;
		this.statusBarEl.setText(`Confluence: ${summary} · ${ago} ago`);
	}

	private publishCurrentFromStatusBar(): void {
		if (this.isSyncing) {
			new Notice("Publish already in progress");
			return;
		}
		const currentPath = this.activeLeafPath(this.workspace);
		if (!currentPath) {
			new Notice("No active markdown file to publish");
			return;
		}
		this.isSyncing = true;
		this.doPublish(currentPath)
			.then((stats) => {
				new CompletedModal(this.app, { uploadResults: stats }).open();
			})
			.catch((error) => {
				console.error("[Confluence] Publish from status bar failed:", error);
				new CompletedModal(this.app, {
					uploadResults: {
						errorMessage: extractErrorMessage(error),
						failedFiles: [],
						filesUploadResult: [],
						renamedFiles: [],
					},
				}).open();
			})
			.finally(() => {
				this.isSyncing = false;
			});
	}

	/** Persist publish state without re-running init() (which rebuilds the Publisher). */
	private async persistPublishState(succeeded: number, failed: number): Promise<void> {
		this.settings.lastPublishedAt = Date.now();
		this.settings.lastPublishSucceeded = succeeded;
		this.settings.lastPublishFailed = failed;
		await this.saveData(this.settings);
		this.refreshStatusBar();
	}

	private setPublishChoice(file: TFile, publish: boolean | undefined): void {
		this.adaptor.writePageSettings(file.path, { publish }).catch((error) => {
			console.error(`[Confluence] Could not update ${file.path}:`, error);
			new Notice(`Could not update ${file.path}: ${extractErrorMessage(error)}`);
		});
	}

	/** Used by the settings tab "Clear cache" button. */
	async clearMermaidCache(): Promise<number> {
		const adapter = this.app.vault.adapter;
		const dir = `${this.manifest.dir}/mermaid-cache`;
		if (!(await adapter.exists(dir))) return 0;
		const { files } = await adapter.list(dir);
		let removed = 0;
		for (const f of files) {
			await adapter.remove(f);
			removed++;
		}
		return removed;
	}

	override async onload() {
		await this.init();

		// Default to keeping pages in place on republish.
		// Users can set `connie-dont-change-parent-page: false` to opt into moving.
		ConfluencePageConfig.conniePerPageConfig.dontChangeParentPageId.default = true;

		this.setupStatusBar();

		this.addRibbonIcon("cloud", "Publish to Confluence", async () => {
			if (this.isSyncing) {
				new Notice("Syncing already on going");
				return;
			}

			this.isSyncing = true;
			try {
				const stats = await this.doPublish();
				new CompletedModal(this.app, {
					uploadResults: stats,
				}).open();
			} catch (error) {
				const errorMessage = extractErrorMessage(error);
				console.error("[Confluence] Publish failed with top-level error:", error);
				new CompletedModal(this.app, {
					uploadResults: {
						errorMessage,
						failedFiles: [],
						filesUploadResult: [],
						renamedFiles: [],
					},
				}).open();
			} finally {
				this.isSyncing = false;
			}
		});

		this.addCommand({
			id: "publish-current",
			name: "Publish Current File to Confluence",
			checkCallback: (checking: boolean) => {
				if (!this.isSyncing) {
					if (!checking) {
						const currentPath = this.activeLeafPath(this.workspace);
						if (!currentPath) {
							new Notice("No active markdown file to publish");
							return false;
						}
						this.isSyncing = true;
						this.doPublish(currentPath)
							.then((stats) => {
								new CompletedModal(this.app, {
									uploadResults: stats,
								}).open();
							})
							.catch((error) => {
								console.error("[Confluence] Publish current file failed:", error);
								new CompletedModal(this.app, {
									uploadResults: {
										errorMessage: extractErrorMessage(error),
										failedFiles: [],
										filesUploadResult: [],
										renamedFiles: [],
									},
								}).open();
							})
							.finally(() => {
								this.isSyncing = false;
							});
					}
					return true;
				}
				return true;
			},
		});

		this.addCommand({
			id: "publish-all",
			name: "Publish All to Confluence",
			checkCallback: (checking: boolean) => {
				if (!this.isSyncing) {
					if (!checking) {
						this.isSyncing = true;
						this.doPublish()
							.then((stats) => {
								new CompletedModal(this.app, {
									uploadResults: stats,
								}).open();
							})
							.catch((error) => {
								console.error("[Confluence] Publish all failed:", error);
								new CompletedModal(this.app, {
									uploadResults: {
										errorMessage: extractErrorMessage(error),
										failedFiles: [],
										filesUploadResult: [],
										renamedFiles: [],
									},
								}).open();
							})
							.finally(() => {
								this.isSyncing = false;
							});
					}
				}
				return true;
			},
		});

		this.addCommand({
			id: "check-links",
			name: "Check Confluence links and titles (dry run)",
			checkCallback: (checking: boolean) => {
				if (this.isSyncing) return false;
				if (checking) return true;
				this.isSyncing = true;
				const notice = new Notice("Checking Confluence links and titles…", 0);
				this.runDryRun()
					.then((result) => {
						const errors = result.diagnostics.filter((d) => d.severity === "error").length;
						const warnings = result.diagnostics.length - errors;
						notice.hide();
						new Notice(
							`Confluence check done — ${result.counts.publishablePages} page(s), ` +
								`${result.renames.length} rename(s), ✗${errors} ⚠${warnings}`,
							5000,
						);
					})
					.catch((error) => {
						notice.hide();
						console.error("[Confluence] Link/title check failed:", error);
						new CompletedModal(this.app, {
							uploadResults: {
								errorMessage: extractErrorMessage(error),
								failedFiles: [],
								filesUploadResult: [],
								renamedFiles: [],
							},
						}).open();
					})
					.finally(() => {
						this.isSyncing = false;
					});
				return true;
			},
		});

		this.addCommand({
			id: "force-publish-all",
			name: "Force republish all to Confluence (ignore unchanged)",
			checkCallback: (checking: boolean) => {
				if (!this.isSyncing) {
					if (!checking) {
						this.isSyncing = true;
						this.doPublish(undefined, true)
							.then((stats) => {
								new CompletedModal(this.app, {
									uploadResults: stats,
								}).open();
							})
							.catch((error) => {
								console.error("[Confluence] Force republish all failed:", error);
								new CompletedModal(this.app, {
									uploadResults: {
										errorMessage: extractErrorMessage(error),
										failedFiles: [],
										filesUploadResult: [],
										renamedFiles: [],
									},
								}).open();
							})
							.finally(() => {
								this.isSyncing = false;
							});
					}
				}
				return true;
			},
		});

		this.addCommand({
			id: "enable-publishing",
			name: "Enable publishing to Confluence",
			editorCheckCallback: (checking, _editor, { file }) => {
				if (!file || ["published", "not-a-note"].includes(this.adaptor.publishStatus(file.path))) return false;
				if (!checking) this.setPublishChoice(file, this.adaptor.needsOptIn(file.path) ? true : undefined);
				return true;
			},
		});

		this.addCommand({
			id: "disable-publishing",
			name: "Disable publishing to Confluence",
			editorCheckCallback: (checking, _editor, { file }) => {
				if (!file || this.adaptor.publishStatus(file.path) !== "published") return false;
				if (!checking) this.setPublishChoice(file, false);
				return true;
			},
		});

		this.addCommand({
			id: "page-settings",
			name: "Update Confluence Page Settings",
			editorCallback: (_editor, view) => {
				if (!view.file) {
					return false;
				}

				const frontMatter = this.app.metadataCache.getCache(view.file.path)?.frontmatter;

				const file = view.file;

				new ConfluencePerPageForm(this.app, {
					config: ConfluencePageConfig.conniePerPageConfig,
					initialValues: mapFrontmatterToConfluencePerPageUIValues(frontMatter),
					onSubmit: (values, close) => {
						const valuesToSet: Partial<ConfluencePageConfig.ConfluencePerPageAllValues> = {};
						for (const propertyKey in values) {
							if (Object.prototype.hasOwnProperty.call(values, propertyKey)) {
								const element = values[propertyKey as keyof ConfluencePerPageUIValues];
								if (element.isSet) {
									valuesToSet[propertyKey as keyof ConfluencePerPageUIValues] = element.value as never;
								}
							}
						}
						this.adaptor.writePageSettings(file.path, valuesToSet);
						close();
					},
				}).open();
				return true;
			},
		});

		this.addSettingTab(new ConfluenceSettingTab(this.app, this));
	}

	async loadSettings() {
		this.settings = settingsFrom(await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
		await this.init();
	}
}

function extractErrorMessage(error: unknown): string {
	if (error instanceof Error) {
		// Include the response data if it's an HTTPError
		if ("response" in error && typeof (error as any).response === "object") {
			const resp = (error as any).response;
			const data = typeof resp.data === "string" ? resp.data : JSON.stringify(resp.data);
			return `${error.message}\n\nAPI Response (status ${resp.status ?? "unknown"}):\n${data?.substring(0, 500) ?? "(empty)"}`;
		}
		return error.message;
	}
	if (typeof error === "string") {
		return error;
	}
	try {
		return JSON.stringify(error, null, 2);
	} catch {
		return String(error);
	}
}

function polyfillRecursive(obj: any) {
	if (obj && typeof obj === "object") {
		if ("username" in obj && !("accountId" in obj)) {
			obj.accountId = obj.username;
		}
		// Data Center attachment responses differ from Cloud in several ways.
		// The library expects Cloud-style fields. Polyfill them for Data Center:
		//
		// Publisher.js:82-91 builds currentAttachments using:
		//   - curr.metadata.comment       → CRASH if metadata absent
		//   - curr.extensions.fileId       → absent on DC
		//   - curr.extensions.collectionName → absent on DC
		//
		// Attachments.js:37,87 reads:
		//   - attachmentUploadResponse.extensions.fileId → absent on DC
		//
		if ("type" in obj && obj.type === "attachment" && "id" in obj) {
			// Ensure extensions object exists
			if (!obj.extensions) {
				obj.extensions = {};
			}
			// Polyfill fileId from the attachment's top-level id
			if (!obj.extensions.fileId) {
				obj.extensions.fileId = obj.id;
			}
			// Polyfill collectionName from the container id
			if (!obj.extensions.collectionName && obj.container?.id) {
				obj.extensions.collectionName = `contentId-${obj.container.id}`;
			}
			// Ensure metadata.comment exists (used as file hash for dedup)
			if (!obj.metadata) {
				obj.metadata = {};
			}
			if (obj.metadata.comment === undefined) {
				obj.metadata.comment = "";
			}
		}
		for (const key in obj) {
			if (Object.prototype.hasOwnProperty.call(obj, key)) {
				polyfillRecursive(obj[key]);
			}
		}
	}
}

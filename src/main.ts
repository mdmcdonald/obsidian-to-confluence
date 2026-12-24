import { MarkdownView, Notice, Plugin, TFile } from "obsidian";
import { ConfluencePageConfig, MermaidRendererPlugin } from "@markdown-confluence/lib";
import ObsidianAdaptor from "./adaptors/obsidian";
import { CompletedModal } from "./CompletedModal";
import {
	ConfluencePerPageForm,
	ConfluencePerPageUIValues,
	mapFrontmatterToConfluencePerPageUIValues,
} from "./ConfluencePerPageForm";
import { ConfluenceSettingTab } from "./ConfluenceSettingTab";
import { DataCenterSettingsLoader } from "./DataCenterSettingsLoader";
import { formatDryRunReport, type DryRunInput, type DryRunResult } from "./dryRun";
import { MermaidElectronPNGRenderer } from "./MermaidElectronPNGRenderer";
import { ObsidianConfluenceClient } from "./MyBaseClient";
import type { UploadResults } from "./publishResults";
import { PublishRun } from "./publishRun";
import { runSettings, settingsFrom, type ObsidianPluginSettings } from "./settings";
import { errorText } from "./text";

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

export default class ConfluencePlugin extends Plugin {
	settings!: ObsidianPluginSettings;
	/** Answers the enable and disable commands. Each publish and check has its own. */
	private adaptor!: ObsidianAdaptor;
	/** A publish or a check is running. */
	private isBusy = false;
	private isUnloaded = false;
	private statusBarEl: HTMLElement | null = null;

	getConfluenceClient(settings = runSettings(this.settings)): ObsidianConfluenceClient {
		const authentication = settings.usePersonalAccessToken
			? { bearer: settings.accessToken }
			: { basic: { username: settings.atlassianUserName, password: settings.atlassianPassword } };

		return new ObsidianConfluenceClient({
			host: settings.confluenceBaseUrl,

			authentication: authentication as any,
			debugLogging: settings.debugLogging,
			latexRendering: settings.latexRendering,
			retryMax: settings.retryMax,
			retryBaseMs: settings.retryBaseMs,
			requestTimeoutMs: settings.requestTimeoutMs,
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

	private createAdaptor(settings = runSettings(this.settings)): ObsidianAdaptor {
		return new ObsidianAdaptor(this.app.vault, this.app.metadataCache, settings, this.app);
	}

	/** Make the enable and disable commands follow the current settings. */
	private applySettings(): void {
		this.adaptor = this.createAdaptor();
		void this.adaptor.loadExclusionRules();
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
		const settings = runSettings(this.settings);
		const adaptor = this.createAdaptor(settings);
		const paths = await adaptor.computePublishContext();

		// Rendering each page is what produces the link diagnostics, the derived
		// label set and the attachment list; a page that fails to render is a
		// finding in its own right rather than a reason to abandon the report.
		for (const path of paths) {
			try {
				await adaptor.loadMarkdownFile(path);
			} catch (e) {
				console.warn(`[Confluence] Dry run could not render ${path}:`, e);
			}
		}

		const folderTitles = adaptor.getFolderTitles();
		const exclusions = adaptor.getExclusions();
		const derived = adaptor.getAllDerivedLabels();
		const dropped = adaptor.getDroppedLabelCounts();

		const input: DryRunInput = {
			folderToPublish: settings.folderToPublish || "(vault root)",
			generatedAt: new Date().toISOString(),
			counts: {
				publishablePages: paths.length,
				folderPages: folderTitles.length,
				excludedByGlob: exclusions.excluded,
				excludedByFrontmatter: exclusions.optedOut,
			},
			overruledExclusions: exclusions.overruled,
			renames: adaptor.getTitleRenames(),
			landingConflicts: adaptor.getLandingConflicts(),
			folderTitles,
			diagnostics: adaptor.getDiagnostics(),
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
		const reportPath = await this.writeDryRunReport(settings.dryRunReportPath, report);
		return { ...input, report, reportPath };
	}

	/**
	 * Write the dry-run report into the vault and open it. Returns the path it
	 * landed at, or "" when the write failed — a report we could not save is
	 * still returned in memory rather than lost.
	 */
	private async writeDryRunReport(path: string, report: string): Promise<string> {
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

	/** Publish every note, or the one at `onlyPath`. See PublishRun. */
	async doPublish(onlyPath?: string, force = false): Promise<UploadResults> {
		const settings = runSettings(this.settings);
		const notice = new Notice("Publishing to Confluence…", 0);
		const run = new PublishRun({
			settings,
			settingsLoader: new DataCenterSettingsLoader({ ...settings }),
			adaptor: this.createAdaptor(settings),
			client: this.getConfluenceClient(settings),
			plugins: [new MermaidRendererPlugin(new MermaidElectronPNGRenderer(settings.mermaidQuality, this))],
			store: this.publishStore(),
			onProgress: (message) => {
				notice.setMessage(`Publishing to Confluence\n${message}`);
				this.refreshStatusBar(`Confluence: ${message}`);
			},
			isStopped: () => this.isUnloaded,
		});
		try {
			const results = await run.publish(onlyPath, force);
			const { filesUploadResult, failedFiles, orphansHandled, skipped } = results;
			this.settings.lastPublishedAt = Date.now();
			this.settings.lastPublishSucceeded = filesUploadResult.length;
			this.settings.lastPublishFailed = failedFiles.length;
			await this.publishStore().save();
			new Notice(
				[
					this.isUnloaded ? "Confluence publish stopped —" : "Confluence publish done —",
					`✓${filesUploadResult.length} ✗${failedFiles.length}`,
					skipped ? `⏭${skipped}` : "",
					orphansHandled?.removed.length ? `🗑${orphansHandled.removed.length}` : "",
				]
					.filter(Boolean)
					.join(" "),
				3000,
			);
			return results;
		} finally {
			notice.hide();
			this.refreshStatusBar();
		}
	}

	private publishStore() {
		const { settings } = this;
		return {
			get records() {
				return settings.publishedPages;
			},
			set records(records) {
				settings.publishedPages = records;
			},
			save: async () => {
				// Once the plugin is off, a newer instance may own the settings file.
				if (!this.isUnloaded) await this.saveData(settings);
			},
		};
	}

	/** Run one publish or check at a time, and show an error that ends it. */
	private async runExclusive(task: () => Promise<void>): Promise<void> {
		if (this.isBusy) {
			new Notice("Confluence: a publish or check is already running.");
			return;
		}
		this.isBusy = true;
		try {
			await task();
		} catch (error) {
			console.error("[Confluence]", error);
			this.showResults({
				errorMessage: errorText(error),
				failedFiles: [],
				filesUploadResult: [],
				renamedFiles: [],
			});
		} finally {
			this.isBusy = false;
		}
	}

	private showResults(uploadResults: UploadResults): void {
		if (!this.isUnloaded) new CompletedModal(this.app, { uploadResults }).open();
	}

	private publishAndReport(onlyPath?: string, force = false): Promise<void> {
		return this.runExclusive(async () => this.showResults(await this.doPublish(onlyPath, force)));
	}

	private publishCurrentFile(): void {
		const path = this.app.workspace.getActiveViewOfType(MarkdownView)?.file?.path;
		if (path) void this.publishAndReport(path);
		else new Notice("No active markdown file to publish");
	}

	private checkAndReport(): Promise<void> {
		return this.runExclusive(async () => {
			const notice = new Notice("Checking Confluence links and titles…", 0);
			try {
				const { counts, diagnostics, renames } = await this.runDryRun();
				const errors = diagnostics.filter((d) => d.severity === "error").length;
				new Notice(
					`Confluence check done — ${counts.publishablePages} page(s), ${renames.length} rename(s), ` +
						`✗${errors} ⚠${diagnostics.length - errors}`,
					5000,
				);
			} finally {
				notice.hide();
			}
		});
	}

	private setupStatusBar(): void {
		this.statusBarEl = this.addStatusBarItem();
		this.statusBarEl.addClass("confluence-status-bar");
		this.statusBarEl.style.cursor = "pointer";
		this.statusBarEl.setAttribute("aria-label", "Click to publish current file to Confluence");
		this.statusBarEl.addEventListener("click", () => this.publishCurrentFile());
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

	private setPublishChoice(file: TFile, publish: boolean | undefined): void {
		this.adaptor.writePageSettings(file.path, { publish }).catch((error) => {
			console.error(`[Confluence] Could not update ${file.path}:`, error);
			new Notice(`Could not update ${file.path}: ${errorText(error)}`);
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
		await this.loadSettings();
		this.adaptor = this.createAdaptor();
		// The exclusion list file can only be read once the vault has loaded.
		this.app.workspace.onLayoutReady(() => void this.adaptor.loadExclusionRules());

		// Default to keeping pages in place on republish.
		// Users can set `connie-dont-change-parent-page: false` to opt into moving.
		ConfluencePageConfig.conniePerPageConfig.dontChangeParentPageId.default = true;

		this.setupStatusBar();

		this.addRibbonIcon("cloud", "Publish to Confluence", () => this.publishAndReport());
		this.addCommand({
			id: "publish-current",
			name: "Publish Current File to Confluence",
			callback: () => this.publishCurrentFile(),
		});
		this.addCommand({
			id: "publish-all",
			name: "Publish All to Confluence",
			callback: () => this.publishAndReport(),
		});
		this.addCommand({
			id: "force-publish-all",
			name: "Force republish all to Confluence (ignore unchanged)",
			callback: () => this.publishAndReport(undefined, true),
		});
		this.addCommand({
			id: "check-links",
			name: "Check Confluence links and titles (dry run)",
			callback: () => this.checkAndReport(),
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
		this.applySettings();
	}

	/** A publish that is running stops after its current batch. */
	override onunload(): void {
		this.isUnloaded = true;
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

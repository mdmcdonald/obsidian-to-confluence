import { MarkdownView, Notice, Plugin, TFile } from "obsidian";
import { ConfluencePageConfig } from "@markdown-confluence/lib";
import ObsidianAdaptor from "./adaptors/obsidian";
import { CompletedModal } from "./CompletedModal";
import { ConfluencePerPageForm } from "./ConfluencePerPageForm";
import { ConfluenceSettingTab } from "./ConfluenceSettingTab";
import { DataCenterClient } from "./DataCenterClient";
import { checkNotes, formatDryRunReport, type DryRunResult } from "./dryRun";
import { MermaidElectronPNGRenderer } from "./MermaidElectronPNGRenderer";
import { pageFields, type valuesToWrite } from "./pageSettings";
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

	private createAdaptor(settings = runSettings(this.settings)): ObsidianAdaptor {
		return new ObsidianAdaptor(this.app.vault, this.app.metadataCache, settings, this.app);
	}

	/** Make the enable and disable commands follow the current settings. */
	private applySettings(): void {
		this.adaptor = this.createAdaptor();
		void this.adaptor.loadExclusionRules();
	}

	/** Check every note without publishing any, and write a report into the vault. See dryRun.ts. */
	async runDryRun(): Promise<DryRunResult> {
		const settings = runSettings(this.settings);
		const findings = await checkNotes(this.createAdaptor(settings), settings);
		const report = formatDryRunReport(findings);
		const reportPath = await this.writeDryRunReport(settings.dryRunReportPath, report);
		return { ...findings, report, reportPath };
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
			adaptor: this.createAdaptor(settings),
			client: new DataCenterClient(settings),
			diagrams: new MermaidElectronPNGRenderer(settings.mermaidQuality, this),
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

	private showResults(results: UploadResults): void {
		if (!this.isUnloaded) new CompletedModal(this.app, results).open();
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

	/** Write settings into a note, and say whether that worked. */
	private async writePageSettings(path: string, values: ReturnType<typeof valuesToWrite>): Promise<boolean> {
		try {
			await this.adaptor.writePageSettings(path, values);
			return true;
		} catch (error) {
			console.error(`[Confluence] Could not update ${path}:`, error);
			new Notice(`Could not update ${path}: ${errorText(error)}`);
			return false;
		}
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
				if (!checking) {
					const publish = this.adaptor.needsOptIn(file.path) ? true : undefined;
					void this.writePageSettings(file.path, { publish });
				}
				return true;
			},
		});

		this.addCommand({
			id: "disable-publishing",
			name: "Disable publishing to Confluence",
			editorCheckCallback: (checking, _editor, { file }) => {
				if (!file || this.adaptor.publishStatus(file.path) !== "published") return false;
				if (!checking) void this.writePageSettings(file.path, { publish: false });
				return true;
			},
		});

		this.addCommand({
			id: "page-settings",
			name: "Update Confluence Page Settings",
			editorCallback: (_editor, { file }) => {
				if (!file) return;
				const fields = pageFields(this.app.metadataCache.getCache(file.path)?.frontmatter);
				new ConfluencePerPageForm(this.app, fields, (values) => this.writePageSettings(file.path, values)).open();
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

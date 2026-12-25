import { MarkdownView, Notice, Plugin, TFile, type TAbstractFile } from "obsidian";
import ObsidianAdaptor from "./adaptors/obsidian";
import { CompletedModal } from "./CompletedModal";
import { ConfluenceSettingTab } from "./ConfluenceSettingTab";
import { DataCenterClient } from "./DataCenterClient";
import { isError } from "./diagnostics";
import { checkNotes, formatDryRunReport, type DryRunInput } from "./dryRun";
import { clearDiagramCache, MermaidPngRenderer } from "./MermaidPngRenderer";
import { CHECK_REPORT_PATH } from "./publishFilter";
import type { UploadResults } from "./publishResults";
import { PublishRun } from "./publishRun";
import { historyFrom, type PublishHistory } from "./publishState";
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
	history!: PublishHistory;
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
	async runDryRun(): Promise<DryRunInput & { report: string }> {
		const findings = await checkNotes(this.createAdaptor(), () => this.isUnloaded);
		const report = formatDryRunReport(findings);
		await this.writeDryRunReport(report);
		return { ...findings, report };
	}

	/** Write the report of a check into the vault and open it. A failure is shown, and does not end the check. */
	private async writeDryRunReport(report: string): Promise<void> {
		const path = CHECK_REPORT_PATH;
		try {
			const existing = this.app.vault.getAbstractFileByPath(path);
			if (existing instanceof TFile) {
				await this.app.vault.modify(existing, report);
			} else {
				await this.app.vault.create(path, report);
			}
			const file = this.app.vault.getAbstractFileByPath(path);
			if (file instanceof TFile) await this.app.workspace.getLeaf(true).openFile(file);
		} catch (e) {
			console.error("[Confluence] Could not write the dry-run report:", e);
			new Notice(`Confluence check: could not write ${path} — see the console.`);
		}
	}

	/** Publish every note, or the one at `onlyPath`. See PublishRun. */
	async doPublish(onlyPath?: string, force = false): Promise<UploadResults> {
		const settings = runSettings(this.settings);
		const notice = new Notice("Publishing to Confluence…", 0);
		const run = new PublishRun({
			settings,
			vault: this.createAdaptor(settings),
			client: new DataCenterClient(settings),
			diagrams: new MermaidPngRenderer(this),
			history: this.history,
			saveHistory: () => this.saveHistory(),
			onProgress: (message) => {
				notice.setMessage(`Publishing to Confluence\n${message}`);
				this.refreshStatusBar(`Confluence: ${message}`);
			},
			isStopped: () => this.isUnloaded,
		});
		try {
			const results = await run.publish(onlyPath, force);
			const { published, failedFiles, orphansHandled, skipped } = results;
			this.history.lastPublishedAt = Date.now();
			this.history.lastPublishSucceeded = published.length;
			this.history.lastPublishFailed = failedFiles.length;
			await this.saveHistory();
			new Notice(
				[
					this.isUnloaded ? "Confluence publish stopped —" : "Confluence publish done —",
					`✓${published.length} ✗${failedFiles.length}`,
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

	/** Run one publish or check at a time. */
	private async runExclusive(task: () => Promise<void>): Promise<void> {
		if (this.isBusy) {
			new Notice("Confluence: a publish or check is already running.");
			return;
		}
		this.isBusy = true;
		try {
			await task();
		} finally {
			this.isBusy = false;
		}
	}

	private publishAndReport(onlyPath?: string, force = false): Promise<void> {
		return this.runExclusive(async () => {
			const outcome = await this.doPublish(onlyPath, force).catch((error) => {
				console.error("[Confluence]", error);
				return error instanceof Error ? error : new Error(errorText(error));
			});
			if (!this.isUnloaded) new CompletedModal(this.app, outcome).open();
		});
	}

	private publishCurrentFile(): void {
		const path = this.app.workspace.getActiveViewOfType(MarkdownView)?.file?.path;
		if (path) void this.publishAndReport(path);
		else new Notice("No active markdown file to publish");
	}

	/**
	 * Run a task that sends nothing to Confluence.
	 *
	 * @param purpose completes "Could not …".
	 * @param task returns what to tell the user.
	 */
	private runAndTell(purpose: string, task: () => Promise<string>): Promise<void> {
		return this.runExclusive(async () => {
			try {
				new Notice(await task(), 5000);
			} catch (error) {
				console.error(`[Confluence] Could not ${purpose}:`, error);
				new Notice(`Could not ${purpose}: ${errorText(error)}`, 10_000);
			}
		});
	}

	private checkAndReport(): Promise<void> {
		return this.runAndTell("check the links and titles", async () => {
			const notice = new Notice("Checking Confluence links and titles…", 0);
			try {
				const { counts, diagnostics, renames } = await this.runDryRun();
				const errors = diagnostics.filter(isError).length;
				return (
					`Confluence check done — ${counts.publishablePages} page(s), ${renames.length} rename(s), ` +
					`✗${errors} ⚠${diagnostics.length - errors}`
				);
			} finally {
				notice.hide();
			}
		});
	}

	private clearDiagrams(): Promise<void> {
		return this.runAndTell("clear the cache of Mermaid diagrams", async () => {
			const count = await clearDiagramCache(this);
			return `Removed ${count} diagram(s). To draw them again, run "Force republish all to Confluence".`;
		});
	}

	private forgetPublished(): Promise<void> {
		return this.runAndTell("forget what has been published", async () => {
			this.history.publishedPages = {};
			await this.saveHistory();
			return "The next publish sends every note again. Pages of notes that are gone already stay in Confluence, and so do old labels.";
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
		const { lastPublishedAt: last, lastPublishFailed: failed = 0, lastPublishSucceeded: succeeded = 0 } = this.history;
		if (!last) {
			this.statusBarEl.setText("Confluence: never published");
			return;
		}
		const ago = humanizeMillis(Date.now() - last);
		const summary = failed > 0 ? `✗ ${failed} failed (${succeeded} ok)` : `✓ ${succeeded} ok`;
		this.statusBarEl.setText(`Confluence: ${summary} · ${ago} ago`);
	}

	/** Write `connie-publish` into a note, or take it out when it is undefined. */
	private async setPublish(path: string, publish: boolean | undefined): Promise<void> {
		try {
			await this.adaptor.writeProperty(path, "connie-publish", publish);
		} catch (error) {
			console.error(`[Confluence] Could not update ${path}:`, error);
			new Notice(`Could not update ${path}: ${errorText(error)}`);
		}
	}

	override async onload() {
		await this.loadSettings();
		this.adaptor = this.createAdaptor();
		// The exclusion list file can only be read once the vault has loaded. Until then,
		// every file in it also counts as created.
		this.app.workspace.onLayoutReady(() => {
			void this.adaptor.loadExclusionRules();
			const { vault } = this.app;
			const follow = ({ path }: TAbstractFile, oldPath?: string) => {
				if ([path, oldPath].includes(this.adaptor.settings.excludeListFile)) void this.adaptor.loadExclusionRules();
			};
			this.registerEvent(vault.on("modify", follow));
			this.registerEvent(vault.on("create", follow));
			this.registerEvent(vault.on("rename", follow));
			this.registerEvent(vault.on("delete", follow));
		});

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
			id: "clear-diagram-cache",
			name: "Clear the cache of Mermaid diagrams",
			callback: () => this.clearDiagrams(),
		});
		this.addCommand({
			id: "forget-published",
			name: "Forget what has been published to Confluence",
			callback: () => this.forgetPublished(),
		});

		this.addCommand({
			id: "enable-publishing",
			name: "Enable publishing to Confluence",
			editorCheckCallback: (checking, _editor, { file }) => {
				if (!file || ["published", "not-a-note"].includes(this.adaptor.publishStatus(file.path))) return false;
				if (!checking) void this.setPublish(file.path, this.adaptor.needsOptIn(file.path) ? true : undefined);
				return true;
			},
		});

		this.addCommand({
			id: "disable-publishing",
			name: "Disable publishing to Confluence",
			editorCheckCallback: (checking, _editor, { file }) => {
				if (!file || this.adaptor.publishStatus(file.path) !== "published") return false;
				if (!checking) void this.setPublish(file.path, false);
				return true;
			},
		});

		this.addSettingTab(new ConfluenceSettingTab(this.app, this));
	}

	async loadSettings() {
		const stored = await this.loadData();
		this.settings = settingsFrom(stored);
		this.history = historyFrom(stored, this.settings.confluenceParentId.trim());
	}

	async saveSettings() {
		await this.save();
		this.applySettings();
	}

	private async saveHistory(): Promise<void> {
		// Once the plugin is off, a newer instance may own the file.
		if (!this.isUnloaded) await this.save();
	}

	private save(): Promise<void> {
		return this.saveData({ ...this.settings, ...this.history });
	}

	/** A publish that is running stops after its current batch. */
	override onunload(): void {
		this.isUnloaded = true;
	}
}

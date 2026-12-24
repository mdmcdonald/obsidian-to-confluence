/** The plugin's settings: what they are, their defaults, and how old ones are carried over. */
import type { LatexRendering } from "./AdfToStorageFormat";
import { DEFAULT_ASSET_EXTENSIONS, type AssetLinkMode } from "./attachments";
import type { ChildrenMacroMode } from "./folderTree";
import type { PNGQuality } from "./MermaidElectronPNGRenderer";
import { vaultPath } from "./paths";
import type { DeletedNoteAction } from "./publishResults";
import { migrateRecords, type PublishRecord } from "./publishState";
import type { LabelSources } from "./taxonomyLabels";
import type { ConsumeFirstHeading, TitleSource } from "./titleResolution";

export interface ObsidianPluginSettings {
	confluenceBaseUrl: string;
	/** A Personal Access Token. */
	accessToken: string;
	confluenceParentId: string;
	/** Vault path. Empty for the whole vault. */
	folderToPublish: string;
	mermaidQuality: PNGQuality;
	batchSize: number;
	batchDelayMs: number;
	debugLogging: boolean;
	/** Give notes that share a title a unique suffix. */
	deduplicateTitles: boolean;
	/** Skip publishing notes whose rendered content is unchanged since last publish. */
	skipUnchanged: boolean;
	/** Emit a Page Properties panel from each note's frontmatter. */
	showMetadataPanel: boolean;
	/** Project taxonomy frontmatter (subject, type) onto Confluence labels. */
	mapTaxonomyToLabels: boolean;
	/** Mirror the vault folder hierarchy as nested Confluence pages. */
	preserveFolderStructure: boolean;
	/** What to do with a Confluence page whose source note was deleted/unpublished. */
	onDeletedNote: DeletedNoteAction;
	/**
	 * Safety cap: if a single full publish would remove more than this many
	 * pages, skip removal and report instead (guards against a misconfigured
	 * "Folder to publish" orphaning the whole space). 0 = no limit.
	 */
	maxDeletePerPublish: number;
	/**
	 * Per-path publish record (Confluence pageId + content hash) used by
	 * skip-unchanged and deletion detection. Keyed by vault path.
	 */
	publishedPages: Record<string, PublishRecord>;
	// -- Navigation publishing (see docs/navigation-publishing-spec.md) ------
	/** Where a page's title comes from before `connie-title` overrides it. */
	titleSource: TitleSource;
	/** Whether the body's first heading is removed once it became the title. */
	consumeFirstHeading: ConsumeFirstHeading;
	/** Folder pages titled by their landing file, or by the folder name. */
	folderTitleSource: "segment" | "landing";
	/** Folder path (or basename) → the title its page should carry. */
	folderDisplayNames: Record<string, string>;
	/** Glob patterns excluded from the publish set, one per line in settings. */
	excludeGlobs: string[];
	/** Vault-relative YAML/text file holding more exclusion patterns. */
	excludeListFile: string;
	/** How a link to a non-markdown file is published. */
	assetLinkMode: AssetLinkMode;
	/** Base URL used by assetLinkMode "base-url". */
	assetLinkBaseUrl: string;
	/** File extensions treated as linkable assets. */
	assetLinkExtensions: string[];
	/** Which frontmatter fields feed the Confluence label set. */
	labelSources: LabelSources;
	/** Vault-relative YAML vocabulary; labels outside it are dropped. */
	labelAllowlistFile: string;
	/** Per-source label prefixes, e.g. { type: "type-" }. */
	labelPrefixes: Record<string, string>;
	/** Maximum labels applied per page (0 = uncapped). */
	labelMaxPerPage: number;
	/** Publish the root folder's landing file into the configured parent page. */
	publishRootLanding: boolean;
	/** Children Display macro policy for folder pages. */
	childrenMacro: ChildrenMacroMode;
	/** Vault path the "Check Confluence links and titles" report is written to. */
	dryRunReportPath: string;
	/** LaTeX rendering strategy (Appfire macros, or a readable code fallback). */
	latexRendering: LatexRendering;
	/** Maximum retries per API request on 429 / 5xx / network errors. */
	retryMax: number;
	/** Base retry backoff in milliseconds (doubled each attempt). */
	retryBaseMs: number;
	/** Per-request timeout in milliseconds (0 = no timeout). */
	requestTimeoutMs: number;
	/** Epoch ms of last publish completion. Status-bar uses for "X min ago". */
	lastPublishedAt?: number;
	lastPublishSucceeded?: number;
	lastPublishFailed?: number;
}

/** Every default keeps what the plugin did before the setting existed. */
export const DEFAULT_SETTINGS: ObsidianPluginSettings = {
	confluenceBaseUrl: "",
	accessToken: "",
	confluenceParentId: "",
	folderToPublish: "",
	mermaidQuality: "high",
	batchSize: 20,
	batchDelayMs: 0,
	debugLogging: false,
	deduplicateTitles: true,
	skipUnchanged: true,
	showMetadataPanel: true,
	mapTaxonomyToLabels: false,
	preserveFolderStructure: true,
	onDeletedNote: "off",
	maxDeletePerPublish: 25,
	publishedPages: {},
	titleSource: "filename",
	consumeFirstHeading: "never",
	folderTitleSource: "segment",
	folderDisplayNames: {},
	excludeGlobs: [],
	excludeListFile: "",
	assetLinkMode: "text",
	assetLinkBaseUrl: "",
	assetLinkExtensions: [...DEFAULT_ASSET_EXTENSIONS],
	labelSources: { tags: true, subject: true, type: true, domain: false, status: false, lifecycle_phase: false },
	labelAllowlistFile: "",
	labelPrefixes: {},
	labelMaxPerPage: 0,
	publishRootLanding: false,
	childrenMacro: "off",
	dryRunReportPath: "_confluence-check.md",
	latexRendering: "appfire",
	retryMax: 3,
	retryBaseMs: 1000,
	requestTimeoutMs: 60000,
};

/** What is stored next to the settings, and has no value until the first publish. */
const LAST_PUBLISH = ["lastPublishedAt", "lastPublishSucceeded", "lastPublishFailed"];

/**
 * Complete the settings Obsidian has stored, and carry over retired ones. Anything
 * else is left out, such as the password that the plugin once signed in with, so it
 * is gone from the settings file when that is next saved.
 */
export function settingsFrom(stored: Readonly<Record<string, unknown>> | null | undefined): ObsidianPluginSettings {
	const known = new Set([...Object.keys(DEFAULT_SETTINGS), ...LAST_PUBLISH]);
	// A null left by an earlier version means "not set", so it takes the default.
	const saved = Object.entries(stored ?? {}).filter(([key, value]) => known.has(key) && value != null);
	const settings: ObsidianPluginSettings = { ...structuredClone(DEFAULT_SETTINGS), ...Object.fromEntries(saved) };
	settings.labelSources = { ...DEFAULT_SETTINGS.labelSources, ...settings.labelSources };
	settings.publishedPages = migrateRecords(settings.publishedPages, settings.confluenceParentId.trim());

	// The library's own switch for titles from headings, from before "Page title
	// source" existed. It also removed the heading that became the title.
	if (stored?.firstHeadingPageTitle === true && settings.titleSource === "filename") {
		settings.titleSource = "first-heading";
		if (settings.consumeFirstHeading === "never") settings.consumeFirstHeading = "when-matching";
	}

	// Archiving a page is a Cloud API that Data Center does not document.
	if ((settings.onDeletedNote as string) === "archive") settings.onDeletedNote = "report";
	return settings;
}

/**
 * The settings for one publish or check: a copy, so that nothing changes halfway,
 * with typed addresses and paths tidied and dependent settings resolved.
 */
export function runSettings(settings: ObsidianPluginSettings): ObsidianPluginSettings {
	const run = structuredClone(settings);
	run.confluenceBaseUrl = run.confluenceBaseUrl.trim().replace(/\/+$/, "");
	run.confluenceParentId = run.confluenceParentId.trim();
	run.accessToken = run.accessToken.trim();
	run.assetLinkBaseUrl = run.assetLinkBaseUrl.trim();
	run.folderToPublish = vaultPath(run.folderToPublish);
	run.excludeListFile = vaultPath(run.excludeListFile);
	run.labelAllowlistFile = vaultPath(run.labelAllowlistFile);
	run.dryRunReportPath = vaultPath(run.dryRunReportPath) || DEFAULT_SETTINGS.dryRunReportPath;
	// A README is only the page of its folder where folders have pages.
	if (!run.preserveFolderStructure) run.publishRootLanding = false;
	return run;
}

/** Read a setting that is typed as JSON and maps texts to texts. Throws when it is anything else. */
export function parseTextMap(json: string): Record<string, string> {
	if (json.trim() === "") return {};
	const map: unknown = JSON.parse(json);
	if (typeof map !== "object" || map === null || Array.isArray(map)) {
		throw new Error('It must be a JSON object, such as {"name": "text"}.');
	}
	for (const [key, value] of Object.entries(map)) {
		if (typeof value !== "string") throw new Error(`The value of "${key}" must be a text in quotation marks.`);
	}
	return map as Record<string, string>;
}

/** The plugin's settings: what they are, their defaults, and how old ones are carried over. */
import type { LatexRendering } from "./AdfToStorageFormat";
import { vaultPath } from "./paths";
import type { DeletedNoteAction } from "./publishResults";
import { migrateRecords, type PublishRecord } from "./publishState";
import { DEFAULT_PANEL_PROPERTIES } from "./propertyLists";
import type { TitleSource } from "./titleResolution";

export interface ObsidianPluginSettings {
	confluenceBaseUrl: string;
	/** A Personal Access Token. */
	accessToken: string;
	confluenceParentId: string;
	/** Vault path. Empty for the whole vault. */
	folderToPublish: string;
	batchSize: number;
	debugLogging: boolean;
	/** The properties in the panel at the top of each page (see propertyLists.ts). Without any, there is no panel. */
	panelProperties: string[];
	/** The properties whose values become labels, in the same form. */
	labelProperties: string[];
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
	/** Leave out a first heading that says no more than the title. */
	removeRepeatedHeading: boolean;
	/** Glob patterns excluded from the publish set, one per line in settings. */
	excludeGlobs: string[];
	/** Vault-relative YAML/text file holding more exclusion patterns. */
	excludeListFile: string;
	/** Attach the files that a note links to. Without this, only the text of such a link is shown. */
	attachLinkedFiles: boolean;
	/** Vault-relative YAML vocabulary; tags outside it do not become labels. */
	labelAllowlistFile: string;
	/** Publish the root folder's landing file into the configured parent page. */
	publishRootLanding: boolean;
	/** LaTeX rendering strategy (Appfire macros, or a readable code fallback). */
	latexRendering: LatexRendering;
	/** Epoch ms of last publish completion. Status-bar uses for "X min ago". */
	lastPublishedAt?: number;
	lastPublishSucceeded?: number;
	lastPublishFailed?: number;
}

/** What a new vault starts with. */
export const DEFAULT_SETTINGS: ObsidianPluginSettings = {
	confluenceBaseUrl: "",
	accessToken: "",
	confluenceParentId: "",
	folderToPublish: "",
	batchSize: 20,
	debugLogging: false,
	panelProperties: [...DEFAULT_PANEL_PROPERTIES],
	labelProperties: ["tags"],
	onDeletedNote: "off",
	maxDeletePerPublish: 25,
	publishedPages: {},
	titleSource: "frontmatter",
	removeRepeatedHeading: true,
	excludeGlobs: [],
	excludeListFile: "",
	attachLinkedFiles: false,
	labelAllowlistFile: "",
	publishRootLanding: false,
	latexRendering: "appfire",
};

/** What is kept from the settings file: every setting, and what has no value until the first publish. */
const KNOWN = new Set([
	...Object.keys(DEFAULT_SETTINGS),
	"lastPublishedAt",
	"lastPublishSucceeded",
	"lastPublishFailed",
]);

/** The words that a setting can be, for those that take one of a few. */
const CHOICES = new Map<string, readonly unknown[]>([
	["titleSource", ["frontmatter", "first-heading", "filename"] satisfies TitleSource[]],
	["onDeletedNote", ["off", "report", "trash"] satisfies DeletedNoteAction[]],
	["latexRendering", ["appfire", "fallback"] satisfies LatexRendering[]],
]);

type StoredSettings = Readonly<Record<string, unknown>>;

/** What the settings of earlier versions come to now. */
function carriedOver(stored: StoredSettings): Partial<ObsidianPluginSettings> {
	const carried: Partial<ObsidianPluginSettings> = {};
	// The library's own switch for titles from headings, from before "Page title source".
	if (stored.firstHeadingPageTitle === false)
		Object.assign(carried, { titleSource: "filename", removeRepeatedHeading: false });
	if (stored.consumeFirstHeading != null) carried.removeRepeatedHeading = stored.consumeFirstHeading !== "never";
	// "base-url" linked to the files somewhere else, so they were not meant to be uploaded.
	if (stored.assetLinkMode === "attach") carried.attachLinkedFiles = true;
	if (stored.showMetadataPanel === false) carried.panelProperties = [];
	if (stored.labelSources != null || stored.mapTaxonomyToLabels != null) carried.labelProperties = labelLines(stored);
	return carried;
}

/** The labels were a switch for each of these, one switch for all but the tags, and a JSON map with prefixes. */
function labelLines({ labelSources, mapTaxonomyToLabels, labelPrefixes }: StoredSettings): string[] {
	const isOn: Record<string, unknown> = { tags: true, subject: true, type: true, ...(labelSources as object) };
	const prefixes: Record<string, unknown> = { ...(labelPrefixes as object) };
	const lines = isOn.tags ? ["tags"] : [];
	if (mapTaxonomyToLabels !== true) return lines;
	for (const field of ["subject", "type", "domain", "status", "lifecycle_phase"]) {
		if (!isOn[field]) continue;
		const prefix = prefixes[field] ? `: ${prefixes[field]}` : "";
		lines.push(`${field}${prefix}`);
		// It stood in for a type that a note did not have.
		if (field === "type") lines.push(`document_type${prefix}`);
	}
	return lines;
}

/** Whether a stored setting still exists, and has a value. An earlier version stored null for "not set". */
function isCurrent([key, value]: [string, unknown]): boolean {
	return KNOWN.has(key) && value != null && (CHOICES.get(key)?.includes(value) ?? true);
}

/**
 * Complete the settings Obsidian has stored, and carry over retired ones. Anything
 * else is left out, such as the password that the plugin once signed in with, so it
 * is gone from the settings file when that is next saved.
 */
export function settingsFrom(stored: StoredSettings | null | undefined): ObsidianPluginSettings {
	const settings: ObsidianPluginSettings = {
		...structuredClone(DEFAULT_SETTINGS),
		...carriedOver(stored ?? {}),
		...Object.fromEntries(Object.entries(stored ?? {}).filter(isCurrent)),
	};
	settings.publishedPages = migrateRecords(settings.publishedPages, settings.confluenceParentId.trim());

	// Without folder pages it had no effect, and must not start to replace the parent page.
	if (stored?.preserveFolderStructure === false) settings.publishRootLanding = false;

	// The library's own switch also removed the heading that became the title. It was
	// on before "Page title source" existed, which then stored its default next to it.
	if (stored?.firstHeadingPageTitle === true && (stored.titleSource ?? "filename") === "filename") {
		settings.titleSource = "first-heading";
		settings.removeRepeatedHeading = true;
	}
	return settings;
}

/**
 * The settings for one publish or check: a copy, so that nothing changes halfway,
 * with typed addresses and paths tidied.
 */
export function runSettings(settings: ObsidianPluginSettings): ObsidianPluginSettings {
	const run = structuredClone(settings);
	run.confluenceBaseUrl = run.confluenceBaseUrl.trim().replace(/\/+$/, "");
	run.confluenceParentId = run.confluenceParentId.trim();
	run.accessToken = run.accessToken.trim();
	run.folderToPublish = vaultPath(run.folderToPublish);
	run.excludeListFile = vaultPath(run.excludeListFile);
	run.labelAllowlistFile = vaultPath(run.labelAllowlistFile);
	return run;
}

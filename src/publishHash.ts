/**
 * The fingerprint that decides whether a note has to be published again. It
 * covers everything that decides what its Confluence page looks like and where
 * the page sits, except images edited in place: use Force republish for those.
 */
import SparkMD5 from "spark-md5";
import type { ObsidianPluginSettings } from "./settings";

/**
 * Raise this when a change to the plugin alters the pages it writes, so that
 * notes which have not changed are published again.
 *
 * v4: titles, links and the metadata panel follow stricter rules, and the hash
 * no longer covers what publishing itself writes into a note.
 */
const PUBLISH_HASH_SCHEMA_VERSION = "dc-storage-v4";

/** Settings that change a page without changing its note or its links. */
const RENDER_SETTINGS = [
	"confluenceBaseUrl",
	"confluenceParentId",
	"preserveFolderStructure",
	"childrenMacro",
	"latexRendering",
	"mermaidQuality",
] as const satisfies readonly (keyof ObsidianPluginSettings)[];

/** Frontmatter that publishing writes, or that says nothing about the page. */
const IGNORED_FRONTMATTER = new Set(["connie-page-id", "connie-publish", "position"]);

export interface HashedPage {
	title: string;
	/** The Markdown handed to the library, after every rewrite. */
	contents: string;
	/** The note's frontmatter, with the labels in `tags`. */
	frontmatter: Readonly<Record<string, unknown>>;
	/** The pages above this one (see PublishIndex.parentChainOf). */
	parents: readonly string[];
	/** Name and content hash of each attached file. */
	attachments: readonly string[];
}

export function publishHash(page: HashedPage, settings: ObsidianPluginSettings): string {
	// Sorted, so that reordering keys in a note does not publish it again.
	const frontmatter = Object.entries(page.frontmatter)
		.filter(([key]) => !IGNORED_FRONTMATTER.has(key))
		.sort(([a], [b]) => (a < b ? -1 : 1));
	return SparkMD5.hash(
		JSON.stringify([
			PUBLISH_HASH_SCHEMA_VERSION,
			page.title,
			page.contents,
			frontmatter,
			page.parents,
			page.attachments,
			RENDER_SETTINGS.map((key) => settings[key]),
		]),
	);
}

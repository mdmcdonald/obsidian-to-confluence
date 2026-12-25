/**
 * The fingerprint that decides whether a note has to be published again. It
 * covers everything that decides what its Confluence page looks like and where
 * the page sits.
 */
import SparkMD5 from "spark-md5";
import type { Frontmatter } from "./propertyLists";
import type { ObsidianPluginSettings } from "./settings";

/**
 * Raise this when a change to the plugin alters the pages it writes, so that
 * notes which have not changed are published again.
 *
 * v5: any property can be a link, only ids and terms are made readable, and an
 * `adf` code block is shown as code.
 *
 * v6: what follows a link that does not work in Confluence is no longer lost.
 */
const PUBLISH_HASH_SCHEMA_VERSION = "dc-storage-v6";

/** Settings that change a page without changing its note or its links. */
const RENDER_SETTINGS = [
	"confluenceBaseUrl",
	"confluenceParentId",
	"latexRendering",
] as const satisfies readonly (keyof ObsidianPluginSettings)[];

/** Frontmatter that publishing writes, or that says nothing about the page. */
const IGNORED_FRONTMATTER = new Set(["connie-page-id", "connie-publish", "position"]);

export interface HashedPage {
	title: string;
	/** The Markdown handed to the library, after every rewrite. */
	contents: string;
	/** The note's frontmatter, with the labels in `tags`. */
	frontmatter: Frontmatter;
	/** The pages above this one (see PublishIndex.parentChainOf). */
	parents: readonly string[];
	/** Path and content hash of each attached file and each image. */
	files: readonly string[];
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
			page.files,
			RENDER_SETTINGS.map((key) => settings[key]),
		]),
	);
}

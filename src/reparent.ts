/**
 * Plans which pages to move after a publish.
 *
 * The Data Center server this plugin is used with ignores `ancestors` when a page
 * is created or updated, so every page lands directly under the configured parent
 * page. Its move endpoint (`PUT /content/{id}/move/append/{targetId}`) does work.
 * Comparing the parent a page has with the one it should have is right on a server
 * that does follow `ancestors` as well: there is then nothing to move.
 */

import type { ConfluenceNode } from "@markdown-confluence/lib";

/** What this needs of a page. Both lists of ancestors have the direct parent last. */
export interface PlacedPage {
	file: Pick<ConfluenceNode["file"], "pageId" | "pageTitle" | "absoluteFilePath" | "contentType" | "frontmatter">;
	/** The pages that it should be below. */
	ancestors: string[];
	/** The pages that it is below now. */
	existingPageData: { ancestors: { id: string }[] };
}

export interface ReparentMove {
	pageId: string;
	targetId: string;
	title: string;
	/** Vault path of the note, or the made-up path of a folder page. */
	path: string;
}

/**
 * The moves that put every page under its intended parent. There are none for pages
 * that are there already, for the configured parent page, which has no intended
 * parent, and for blog posts, which cannot have one.
 *
 * `connie-dont-change-parent-page: true` keeps a page where someone put it. One
 * that sits directly under the configured parent page is still moved, because that
 * is where every new page starts on this Confluence.
 *
 * @param isNew whether this publish has made the page, so that nobody has put it anywhere.
 */
export function planReparents(pages: readonly PlacedPage[], isNew: (pageId: string) => boolean): ReparentMove[] {
	const moves: ReparentMove[] = [];
	for (const { file, ancestors, existingPageData } of pages) {
		const intended = ancestors.at(-1);
		if (intended === undefined || file.contentType === "blogpost") continue;
		const current = existingPageData.ancestors.at(-1)?.id;
		if (String(current) === intended) continue;
		const isPinned = file.frontmatter["connie-dont-change-parent-page"] === true;
		if (isPinned && !isNew(file.pageId) && String(current) !== ancestors[0]) continue;
		moves.push({ pageId: file.pageId, targetId: intended, title: file.pageTitle, path: file.absoluteFilePath });
	}
	return moves;
}

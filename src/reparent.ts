/**
 * Plans which pages to move after a publish.
 *
 * The Data Center server this plugin is used with ignores `ancestors` when a page
 * is created or updated, so every page lands directly under the configured parent
 * page. Its move endpoint (`PUT /content/{id}/move/append/{targetId}`) does work.
 * Comparing the parent a page has with the one it should have is right on a server
 * that does follow `ancestors` as well: there is then nothing to move.
 */

export interface ReparentNode {
	file?: {
		pageId?: string;
		pageTitle?: string;
		absoluteFilePath?: string;
		contentType?: string;
		frontmatter?: { [key: string]: unknown };
	};
	/** Intended ancestor chain (page ids, root-first); last element is the direct parent. */
	ancestors?: string[];
	/** The page's CURRENT ancestors in Confluence (root-first), as returned by the API. */
	existingPageData?: { ancestors?: { id?: string }[] };
}

export interface ReparentMove {
	pageId: string;
	targetId: string;
	title: string;
	/** Vault path of the note, or the made-up path of a folder page. */
	path: string;
}

/**
 * Return the moves needed so every page sits under its intended parent. A node is
 * moved only when its current direct parent differs from the intended one (so
 * already-correct pages — including top-level pages already under the parent — are
 * skipped, and a steady-state republish issues no moves). Nodes without a resolved
 * pageId or intended parent (e.g. the root carrier) are skipped, and so are blog
 * posts, which have no parent.
 *
 * `connie-dont-change-parent-page: true` keeps a page where someone put it. One
 * that sits directly under the configured parent page is still moved, because that
 * is where every new page starts on this Confluence.
 */
export function planReparents(nodes: ReparentNode[]): ReparentMove[] {
	const moves: ReparentMove[] = [];
	for (const node of nodes) {
		const chain = node.ancestors ?? [];
		const pageId = node.file?.pageId;
		if (chain.length === 0 || !pageId || node.file?.contentType === "blogpost") continue;
		const intended = chain[chain.length - 1];
		if (!intended) continue;
		const existing = node.existingPageData?.ancestors ?? [];
		const current = existing.length ? existing[existing.length - 1]?.id : undefined;
		if (String(current) === String(intended)) continue; // already correctly parented
		const staysPut = node.file?.frontmatter?.["connie-dont-change-parent-page"] === true;
		if (staysPut && current !== undefined && String(current) !== String(chain[0])) continue;
		moves.push({
			pageId,
			targetId: intended,
			title: node.file?.pageTitle ?? pageId,
			path: node.file?.absoluteFilePath ?? "",
		});
	}
	return moves;
}

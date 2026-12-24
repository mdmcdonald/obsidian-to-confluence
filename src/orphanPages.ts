/**
 * What happens in Confluence to pages whose source note is gone. Which pages
 * those are is decided by `PublishRecords.findOrphans` in publishState.ts.
 */
import { isPageNotFound } from "./httpError";
import type { OrphanSummary } from "./publishResults";

/** The part of the Confluence client this module needs. */
export interface OrphanPageClient {
	content: {
		getContentById(parameters: { id: string }): Promise<{ type?: string }>;
		deleteContent(parameters: { id: string }): Promise<unknown>;
	};
}

/**
 * How many pages to look up when they are only reported. A wrong "Folder to
 * publish" can orphan thousands, and none of those lookups would help.
 */
const LOOKUP_LIMIT = 100;

/**
 * Report or trash orphaned pages.
 *
 * @param limit how many pages one publish may trash, with 0 for no limit. More than that at
 *   once usually means a wrong setting, such as "Folder to publish", so none is trashed then.
 */
export async function handleOrphanPages(
	ids: string[],
	action: OrphanSummary["action"],
	limit: number,
	client: OrphanPageClient,
): Promise<OrphanSummary> {
	const summary: OrphanSummary = { action, ids, removed: [], alreadyGone: [], blogPosts: [], failed: [] };
	const isOverLimit = (count: number) => limit > 0 && count > limit;
	/** Whether this is a page that is still there. What needs no decision is noted in the summary. */
	const isPage = async (id: string): Promise<boolean> => {
		try {
			const { type } = await client.content.getContentById({ id });
			if (type === "blogpost") summary.blogPosts.push(id);
			return type === "page";
		} catch (error) {
			if (!isPageNotFound(error)) throw error;
			summary.alreadyGone.push(id);
			return false;
		}
	};

	// Pages someone has already removed need no decision, so they are neither
	// reported again nor counted against the limit.
	if (action === "report" || isOverLimit(ids.length)) {
		for (const id of ids.slice(0, LOOKUP_LIMIT)) await isPage(id).catch(() => undefined);
	}
	if (action === "report") return summary;
	const settled = new Set([...summary.alreadyGone, ...summary.blogPosts]);
	const remaining = ids.filter((id) => !settled.has(id));
	if (isOverLimit(remaining.length)) return { ...summary, blockedByLimit: limit };

	for (const id of remaining) {
		// Page ids are positive integers. Refuse anything else, so a corrupted
		// record can never address something other than a page.
		if (!/^[1-9][0-9]*$/.test(id)) {
			console.error(`[Confluence] Not trashing orphaned page with invalid id ${JSON.stringify(id)}`);
			summary.failed.push(id);
			continue;
		}
		try {
			if (!(await isPage(id))) continue;
			await client.content.deleteContent({ id });
			summary.removed.push(id);
		} catch (e) {
			if (isPageNotFound(e)) {
				summary.alreadyGone.push(id);
			} else {
				console.error(`[Confluence] Could not trash orphaned page ${id}:`, e);
				summary.failed.push(id);
			}
		}
	}
	return summary;
}

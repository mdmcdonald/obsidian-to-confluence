/**
 * What happens in Confluence to pages whose source note is gone. Which pages
 * those are is decided by `detectOrphans` in publishState.ts.
 */
import { exceedsRemovalCap } from "./publishState";
import type { OrphanSummary } from "./publishResults";

/** The part of the Confluence client this module needs. */
export interface OrphanPageClient {
	content: {
		getContentById(parameters: { id: string }): Promise<unknown>;
		deleteContent(parameters: { id: string }): Promise<unknown>;
	};
}

/**
 * How many pages to look up when they are only reported. A wrong "Folder to
 * publish" can orphan thousands, and none of those lookups would help.
 */
const LOOKUP_LIMIT = 100;

/**
 * Confluence's own answer that a page does not exist, or is hidden from this
 * account. A 404 from anything else (a proxy, a wrong context path) says nothing
 * about the page, so it must not count.
 */
export function isPageNotFound(error: unknown): boolean {
	const response = (error as { response?: { status?: unknown; data?: unknown } } | undefined)?.response;
	if (response?.status !== 404) return false;
	try {
		const data = typeof response.data === "string" ? JSON.parse(response.data) : response.data;
		return data?.statusCode === 404;
	} catch {
		return false;
	}
}

async function findMissing(ids: string[], client: OrphanPageClient): Promise<string[]> {
	const missing: string[] = [];
	for (const id of ids) {
		try {
			await client.content.getContentById({ id });
		} catch (e) {
			if (isPageNotFound(e)) missing.push(id);
		}
	}
	return missing;
}

/** Report or trash orphaned pages. In "trash" mode, `limit` caps one publish (0 = no limit). */
export async function handleOrphanPages(
	ids: string[],
	action: OrphanSummary["action"],
	limit: number,
	client: OrphanPageClient,
): Promise<OrphanSummary> {
	const summary: OrphanSummary = { action, ids, removed: [], alreadyGone: [], failed: [] };
	let remaining = ids;

	// Pages someone has already removed need no decision, so they are neither
	// reported again nor counted against the limit.
	if (action === "report" || exceedsRemovalCap(ids.length, limit)) {
		summary.alreadyGone = await findMissing(ids.slice(0, LOOKUP_LIMIT), client);
		remaining = ids.filter((id) => !summary.alreadyGone.includes(id));
	}
	if (action === "report") return summary;
	if (exceedsRemovalCap(remaining.length, limit)) return { ...summary, blockedByLimit: limit };

	for (const id of remaining) {
		// Page ids are positive integers. Refuse anything else, so a corrupted
		// record can never address something other than a page.
		if (!/^[1-9][0-9]*$/.test(id)) {
			console.error(`[Confluence] Not trashing orphaned page with invalid id ${JSON.stringify(id)}`);
			summary.failed.push(id);
			continue;
		}
		try {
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

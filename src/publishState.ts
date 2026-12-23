/**
 * Pure helpers for the per-note publish record that backs skip-unchanged and
 * deletion detection. Kept free of Obsidian/Confluence APIs so the (destructive)
 * orphan logic can be unit-tested in isolation.
 */

export interface PublishRecord {
	/** Confluence page id this note was last published to. */
	pageId: string;
	/** Hash of the rendered content at last publish (skip-unchanged). */
	hash: string;
	/**
	 * The labels the PLUGIN applied at the last publish. Anything on the remote
	 * page outside this set was added by a human in Confluence and must survive
	 * a republish (F8). Absent on records written before label ownership existed.
	 */
	labels?: string[];
	/**
	 * The note was written into the configured parent page (root landing). The
	 * plugin did not create that page, so it must never remove it, even after
	 * the parent page setting has changed.
	 */
	isParentPage?: true;
}

/**
 * Drop records that are not keyed by a note. Earlier versions also recorded the
 * folder pages the publisher creates, which no note backs, so deletion
 * detection saw every one of them as orphaned.
 */
export function withoutFolderRecords(records: Record<string, PublishRecord>): Record<string, PublishRecord> {
	return Object.fromEntries(Object.entries(records).filter(([path]) => /\.md$/i.test(path)));
}

export interface LivePages {
	/** Every currently-publishable note path. */
	paths: ReadonlySet<string>;
	/** Page ids those notes carry in their frontmatter (`connie-page-id`). */
	pageIds: ReadonlySet<string>;
	/** The configured parent page. */
	parentPageId: string;
	/**
	 * For a path that was the landing note of a folder which is still published
	 * but has no landing note any more: the id of the folder's page, or null when
	 * this publish did not write it. Undefined for every other path.
	 */
	folderPageId(path: string): string | null | undefined;
}

export interface OrphanResult {
	/** Records to keep: every one that still belongs to a publishable note. */
	kept: Record<string, PublishRecord>;
	/** Records whose source note is gone. Their pages may be reported or trashed. */
	orphaned: Record<string, PublishRecord>;
}

/**
 * Split the publish records into those a live note still backs and those whose
 * source note is gone. A record that is in neither set is obsolete.
 *
 * This decides what "trash" mode removes, so it is keyed on page id rather than
 * path: a moved note takes its page id with it, and its page is still live. The
 * id counts as live whether a record or only the note's frontmatter carries it,
 * because a note that moved and then failed to publish has no record yet.
 */
export function detectOrphans(records: Record<string, PublishRecord>, live: LivePages): OrphanResult {
	const kept: Record<string, PublishRecord> = {};
	const orphaned: Record<string, PublishRecord> = {};
	const recordedIds = new Set(Object.entries(records).flatMap(([path, r]) => (live.paths.has(path) ? [r.pageId] : [])));

	for (const [path, record] of Object.entries(records)) {
		if (live.paths.has(path)) {
			kept[path] = record;
			continue;
		}
		if (!record.pageId || record.isParentPage || record.pageId === live.parentPageId) continue;
		if (recordedIds.has(record.pageId)) continue; // moved, and recorded under its new path
		const folderPageId = live.folderPageId(path);
		if (folderPageId === record.pageId) continue; // still in use, as a folder page without a note
		// Keep tracking the page under its old path while its new use is not
		// settled: the note moved but has not been published from its new path,
		// or the folder it was the landing note of has not been written since.
		if (live.pageIds.has(record.pageId) || folderPageId === null) kept[path] = record;
		else orphaned[path] = record;
	}
	return { kept, orphaned };
}

/**
 * Safety valve for destructive deletion: a single publish removing more than
 * `cap` pages is treated as a likely misconfiguration (e.g. a "Folder to
 * publish" typo) and blocked. `cap` of 0 disables the limit.
 */
export function exceedsRemovalCap(orphanCount: number, cap: number): boolean {
	return cap > 0 && orphanCount > cap;
}

// ---------------------------------------------------------------------------
// Label ownership (F8)
// ---------------------------------------------------------------------------

export interface LabelChangePlan {
	/** Labels the plugin must add to the remote page. */
	toAdd: string[];
	/**
	 * Labels the plugin must remove: ones IT applied last time and no longer
	 * derives. A label a human added in Confluence is never in `previousOwned`,
	 * so it is never removed.
	 */
	toRemove: string[];
	/**
	 * Labels present remotely that the plugin does not own and must therefore
	 * restore if the bundled library strips them during its own label pass.
	 */
	toPreserve: string[];
}

/**
 * Diff the label sets for one page.
 *
 * `previousOwned` is what the plugin applied at the last publish (from the
 * publish record), `current` is what it derives now, `remote` is what the page
 * actually carries. Ownership is what makes a republish non-destructive: the
 * plugin only ever removes labels it put there itself.
 *
 * Pure, so the (destructive) removal logic is unit-testable in isolation.
 */
export function planLabelChanges(
	previousOwned: readonly string[] | undefined,
	current: readonly string[],
	remote: readonly string[],
): LabelChangePlan {
	const owned = new Set(previousOwned ?? []);
	const now = new Set(current);
	const there = new Set(remote);

	const toAdd = current.filter((l) => !there.has(l));
	const toRemove = [...owned].filter((l) => !now.has(l) && there.has(l));
	const toPreserve = remote.filter((l) => !owned.has(l) && !now.has(l));

	return { toAdd, toRemove, toPreserve };
}

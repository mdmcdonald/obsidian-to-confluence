/**
 * Pure helpers for the per-note publish record that backs skip-unchanged and
 * deletion detection. Kept free of Obsidian/Confluence APIs so the (destructive)
 * orphan logic can be unit-tested in isolation.
 */

import { baseName } from "./paths";

export interface PublishRecord {
	/** Confluence page id this note was last published to. */
	pageId: string;
	/**
	 * Base URL of the Confluence the page is on. The same id is a different page on
	 * another one. Absent on records from earlier versions, which are taken to be
	 * for the current server.
	 */
	server?: string;
	/** Hash of the rendered content at last publish (skip-unchanged). */
	hash: string;
	/**
	 * The labels the PLUGIN applied at the last publish. Anything on the remote
	 * page outside this set was added by a human in Confluence and must survive
	 * a republish (F8). Absent on records written before label ownership existed.
	 */
	labels?: string[];
	/** The page that this one was put under. Absent when that is the configured parent page. */
	parentId?: string;
	/**
	 * The note was written into the configured parent page (root landing). The
	 * plugin did not create that page, so it must never remove it, even after
	 * the parent page setting has changed.
	 */
	isParentPage?: true;
}

/** What the plugin remembers of earlier publishes. It is kept in the same file as the settings. */
export interface PublishHistory {
	/** What was last published for each note, by vault path. */
	publishedPages: Record<string, PublishRecord>;
	/** Epoch ms of the end of the last publish. This and the two counts are for the status bar. */
	lastPublishedAt?: number;
	lastPublishSucceeded?: number;
	lastPublishFailed?: number;
}

/**
 * Take the history out of what Obsidian has stored.
 *
 * @param parentPageId the parent page in the stored settings.
 */
export function historyFrom(stored: Partial<PublishHistory> | null | undefined, parentPageId: string): PublishHistory {
	const { publishedPages, lastPublishedAt, lastPublishSucceeded, lastPublishFailed } = stored ?? {};
	return {
		publishedPages: migrateRecords(publishedPages ?? {}, parentPageId),
		lastPublishedAt,
		lastPublishSucceeded,
		lastPublishFailed,
	};
}

/**
 * Bring the records of earlier versions up to date. Those versions also recorded
 * the folder pages the publisher creates, which no note backs, so deletion
 * detection saw every one of them as orphaned. They did not mark the parent page.
 */
function migrateRecords(
	records: Readonly<Record<string, PublishRecord>>,
	parentPageId: string,
): Record<string, PublishRecord> {
	return Object.fromEntries(
		Object.entries(records)
			.filter(([path]) => /\.md$/i.test(path))
			.map(([path, record]) => [path, record.pageId === parentPageId ? { ...record, isParentPage: true } : record]),
	);
}

/** Whether a record's page id means anything on this Confluence. */
export function isOnServer(record: PublishRecord, server: string): boolean {
	return record.server === undefined || record.server === server;
}

/**
 * The notes whose page id is from another Confluence, where it is a different page.
 * The id moves with a note, so the records of every path count.
 */
export function notesWithForeignIds(
	paths: readonly string[],
	pageIdOf: (path: string) => string | undefined,
	records: Readonly<Record<string, PublishRecord>>,
	server: string,
): string[] {
	const here = new Set<string>();
	const elsewhere = new Set<string>();
	for (const record of Object.values(records)) (isOnServer(record, server) ? here : elsewhere).add(record.pageId);
	return paths.filter((path) => {
		const id = pageIdOf(path);
		if (id === undefined) return false;
		const own = records[path];
		return own?.pageId === id ? !isOnServer(own, server) : elsewhere.has(id) && !here.has(id);
	});
}

/** A path that no note has, for the record of a page whose note has lost its path to another one. */
function pathOfReplaced(path: string, { pageId }: PublishRecord): string {
	return `${path} (page ${pageId}).md`;
}

/**
 * When a note is deleted and another one is given its name, the record at that
 * path is about the page of the first, while the second carries the id of its own.
 * Move such a record out of the way. The old page then counts as one whose note is
 * gone, and publishing the second note does not erase the record.
 */
export function separateReplacedNotes(
	records: Readonly<Record<string, PublishRecord>>,
	pageIdOf: (path: string) => string | undefined,
	server: string,
): Record<string, PublishRecord> {
	return Object.fromEntries(
		Object.entries(records).map(([path, record]) => {
			const id = pageIdOf(path);
			// The parent page's id is never written into its note.
			const isReplaced = id !== undefined && id !== record.pageId && !record.isParentPage && isOnServer(record, server);
			return [isReplaced ? pathOfReplaced(path, record) : path, record];
		}),
	);
}

/** Record in place that a note has been published. */
export function recordPublished(
	records: Record<string, PublishRecord>,
	path: string,
	record: PublishRecord & { server: string },
): void {
	const previous = records[path];
	// The page of another note that had this path. The new one had no id to tell them apart.
	if (previous && previous.pageId !== record.pageId && !previous.isParentPage && isOnServer(previous, record.server)) {
		records[pathOfReplaced(path, previous)] = previous;
	}
	// The page shows this note now, so any other one that it showed has to be published again.
	for (const other of Object.values(records)) {
		if (other.pageId === record.pageId && isOnServer(other, record.server)) other.hash = "";
	}
	records[path] = record;
}

/**
 * Page id → the note that page belongs to, so that no other note is published
 * over it.
 *
 * The id in a note's frontmatter counts for more than a record, because it moves
 * with the note: a new note can have the path a renamed one was recorded under.
 * Copying a note copies the id too. The page then stays with the note it was
 * recorded for, or else with one that has the same file name, because the note has
 * moved, or else with the one whose path sorts first.
 */
export function pageOwners(
	paths: readonly string[],
	pageIdOf: (path: string) => string | undefined,
	records: Readonly<Record<string, PublishRecord>>,
	server: string,
): Map<string, string> {
	const recorded = (path: string) => {
		const record = records[path];
		return record && isOnServer(record, server) ? record.pageId : undefined;
	};
	const recordedNames = new Set(Object.keys(records).map((path) => `${recorded(path)}/${baseName(path)}`));
	const claim = (path: string, id: string) =>
		recorded(path) === id ? 2 : recordedNames.has(`${id}/${baseName(path)}`) ? 1 : 0;
	const owners = new Map<string, string>();
	// "Note.md" before "Note 1.md".
	const stem = (path: string) => path.replace(/\.md$/i, "");
	for (const path of [...paths].sort((a, b) => (stem(a) < stem(b) ? -1 : 1))) {
		const id = pageIdOf(path);
		if (id === undefined) continue;
		const other = owners.get(id);
		if (other === undefined || claim(path, id) > claim(other, id)) owners.set(id, path);
	}
	for (const path of paths) {
		const id = recorded(path);
		if (id && pageIdOf(path) === undefined && !owners.has(id)) owners.set(id, path);
	}
	return owners;
}

export interface LivePages {
	/** Every currently-publishable note path. */
	paths: ReadonlySet<string>;
	/** The pages of those notes: the ids they carry, and the pages this publish has found for them. */
	pageIds: ReadonlySet<string>;
	/** The configured parent page. */
	parentPageId: string;
	/** Base URL of the configured Confluence. */
	server: string;
	/**
	 * Whether the path was that of the landing note of a folder that is still
	 * published, without one, and whose page this publish has not dealt with.
	 */
	isFolderPending(path: string): boolean;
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
	const recordedIds = new Set(
		Object.entries(records)
			.filter(([path, record]) => live.paths.has(path) && isOnServer(record, live.server))
			.map(([, record]) => record.pageId),
	);

	for (const [path, record] of Object.entries(records)) {
		if (live.paths.has(path)) {
			kept[path] = record;
			continue;
		}
		if (!isOnServer(record, live.server)) continue; // the id is some other page here
		if (!record.pageId || record.isParentPage || record.pageId === live.parentPageId) continue;
		if (recordedIds.has(record.pageId)) continue; // moved, and recorded under its new path
		// Keep tracking the page under its old path while its new use is not
		// settled: the note moved but has not been published from its new path,
		// or the folder it was the landing note of has not been written since.
		if (live.pageIds.has(record.pageId) || live.isFolderPending(path)) kept[path] = record;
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

/** The labels the plugin applied to a page, or undefined when its records do not say. */
export type OwnedLabels = ReadonlySet<string> | undefined;

/**
 * Page id → the labels the plugin applied to that page, for every page that it has
 * published on this server. Keyed by page, not by note, so that they are still known
 * after a note has moved. A moved note can leave a second record of the same page
 * behind, so all of them count.
 */
export function ownedLabels(
	records: Readonly<Record<string, PublishRecord>>,
	server: string,
): Map<string, OwnedLabels> {
	const owned = new Map<string, OwnedLabels>();
	for (const record of Object.values(records)) {
		if (!isOnServer(record, server)) continue;
		const { pageId, labels } = record;
		const known = owned.get(pageId);
		owned.set(pageId, labels ? new Set([...(known ?? []), ...labels]) : known);
	}
	return owned;
}

/**
 * Labels that people added in Confluence. A publish has to send them back, since
 * the library removes every label it is not given. A label the plugin applied
 * itself and no longer derives is left out, so it does go.
 */
export function labelsToPreserve(owned: OwnedLabels, current: readonly string[], remote: readonly string[]): string[] {
	return remote.filter((label) => !owned?.has(label) && !current.includes(label));
}

/**
 * The labels to record as the plugin's own. One that was on the page before, and that
 * the plugin had not applied, belongs to a person, also when the note gives it as well.
 */
export function labelsToOwn(owned: OwnedLabels, current: readonly string[], remote: readonly string[]): string[] {
	return current.filter((label) => owned === undefined || owned.has(label) || !remote.includes(label));
}

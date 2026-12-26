/**
 * What the plugin remembers of earlier publishes, and the rules for its records: which note
 * owns a page, which pages have lost their note, and which labels are the plugin's. Nothing
 * here talks to Obsidian or Confluence, because "trash" mode goes by it and it has to be
 * tested on its own.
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
	/**
	 * Hash of the rendered content at last publish (skip-unchanged). Empty when the
	 * page is out of date or not finished, so that the note is published again.
	 */
	hash: string;
	/**
	 * The labels the PLUGIN applied at the last publish. Anything on the remote
	 * page outside this set was added by a human in Confluence and must survive
	 * a republish (F8). Absent on records written before label ownership existed.
	 */
	labels?: string[];
	/**
	 * The pages of the folders above this one, outermost first. Absent when the page was not
	 * finished, and on records from earlier versions.
	 */
	parents?: string[];
	/**
	 * The note was written into the configured parent page (root landing). The
	 * plugin did not create that page, so it must never remove it, even after
	 * the parent page setting has changed.
	 */
	isParentPage?: true;
	/**
	 * The note is gone or left out, and no folder shows it any more, so its page only
	 * waits to be reported or trashed.
	 */
	isOrphan?: true;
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

export interface LivePages {
	/** Every note that keeps its page: the publish set, and the notes that are held back. */
	paths: ReadonlySet<string>;
	/** The pages of those notes: the ids they carry, and the pages this publish has found for them. */
	pageIds: ReadonlySet<string>;
	/** The configured parent page. */
	parentPageId: string;
	/**
	 * Whether the path was that of the landing note of a folder that is still
	 * published, without one, and whose page this publish has not dealt with.
	 */
	isFolderPending(path: string): boolean;
}

/** The page id that a note carries. */
type PageIdOf = (path: string) => string | undefined;

/**
 * The publish records, as a publish to one Confluence uses them. A record from another one
 * is kept for when the settings go back to it, but says nothing about the pages here.
 */
export class PublishRecords {
	constructor(
		private readonly history: PublishHistory,
		/** Base URL of the configured Confluence. */
		private readonly server: string,
	) {}

	/** How many there are, whichever Confluence they are from. */
	get size(): number {
		return Object.keys(this.history.publishedPages).length;
	}

	/** The old paths of notes that are gone or left out, and whose page can still show them. */
	leftBehind(owners: ReadonlyMap<string, string>): string[] {
		return this.here().flatMap(([path, { pageId, isOrphan }]) => (isOrphan || owners.has(pageId) ? [] : [path]));
	}

	/** The note that was written into the configured parent page. */
	noteOnParentPage(parentPageId: string): string | undefined {
		return this.here().find(([, { pageId, isParentPage }]) => isParentPage && pageId === parentPageId)?.[0];
	}

	/** What was published here for the note at a path. */
	of(path: string): PublishRecord | undefined {
		const record = this.history.publishedPages[path];
		return record && this.isHere(record) ? record : undefined;
	}

	private isHere({ server }: PublishRecord): boolean {
		return server === undefined || server === this.server;
	}

	private here(): [path: string, record: PublishRecord][] {
		return Object.entries(this.history.publishedPages).filter(([, record]) => this.isHere(record));
	}

	/** Record that a note has been published. */
	add(path: string, record: Omit<PublishRecord, "server">): void {
		// The page of another note that had this path. The new one had no id to tell them apart.
		this.setAside(path, record.pageId);
		// The page shows this note now, so any other one that it showed has to be published again.
		for (const other of Object.values(this.history.publishedPages)) {
			if (other.pageId === record.pageId && this.isHere(other)) other.hash = "";
		}
		this.history.publishedPages[path] = { ...record, server: this.server };
	}

	/** Let the next publish write this note, though it has not changed. */
	publishAgain(path: string): void {
		const record = this.of(path);
		if (record) record.hash = "";
	}

	/** Stop tracking these pages. */
	forgetPages(pageIds: ReadonlySet<string>): void {
		for (const [path, { pageId }] of this.here()) {
			if (pageIds.has(pageId)) delete this.history.publishedPages[path];
		}
	}

	/**
	 * When a note is deleted and another one is given its name, the record at that
	 * path is about the page of the first, while the second carries the id of its own.
	 * Move such a record out of the way. The old page then counts as one whose note is
	 * gone, and publishing the second note does not erase the record.
	 */
	separateReplacedNotes(pageIdOf: PageIdOf): void {
		for (const [path] of this.here()) this.setAside(path, pageIdOf(path));
	}

	/** Move the record at a path to one that no note has, when the note there has another page. */
	private setAside(path: string, pageId: string | undefined): void {
		const record = this.of(path);
		// The parent page's id is never written into its note.
		if (!record || pageId === undefined || pageId === record.pageId || record.isParentPage) return;
		delete this.history.publishedPages[path];
		this.history.publishedPages[`${path} (page ${record.pageId}).md`] = record;
	}

	/**
	 * The notes whose page id is from another Confluence, where it is a different page.
	 * The id moves with a note, so the records of every path count.
	 */
	notesWithForeignIds(paths: readonly string[], pageIdOf: PageIdOf): string[] {
		const here = new Set(this.here().map(([, { pageId }]) => pageId));
		const anywhere = new Set(Object.values(this.history.publishedPages).map(({ pageId }) => pageId));
		return paths.filter((path) => {
			const id = pageIdOf(path);
			if (id === undefined) return false;
			const own = this.history.publishedPages[path];
			return own?.pageId === id ? !this.isHere(own) : anywhere.has(id) && !here.has(id);
		});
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
	owners(paths: readonly string[], pageIdOf: PageIdOf): Map<string, string> {
		const recordedNames = new Set(this.here().map(([path, { pageId }]) => `${pageId}/${baseName(path)}`));
		const claim = (path: string, id: string) =>
			this.of(path)?.pageId === id ? 2 : recordedNames.has(`${id}/${baseName(path)}`) ? 1 : 0;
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
			const id = this.of(path)?.pageId;
			if (id && pageIdOf(path) === undefined && !owners.has(id)) owners.set(id, path);
		}
		return owners;
	}

	/**
	 * Drop the records that are obsolete, and return the ids of the pages whose note is
	 * gone. Those may be reported or trashed, and stay recorded until `forgetPages`.
	 *
	 * This decides what "trash" mode removes, so it is keyed on page id rather than
	 * path: a moved note takes its page id with it, and its page is still live. The
	 * id counts as live whether a record or only the note's frontmatter carries it,
	 * because a note that moved and then failed to publish has no record yet.
	 */
	findOrphans(live: LivePages): Set<string> {
		const orphans = new Set<string>();
		const recordedIds = new Set([...live.paths].map((path) => this.of(path)?.pageId));
		for (const [path, record] of Object.entries(this.history.publishedPages)) {
			if (live.paths.has(path)) {
				delete record.isOrphan;
				continue;
			}
			const { pageId, isParentPage } = record;
			const isObsolete =
				!this.isHere(record) || // the id is some other page here
				!pageId ||
				isParentPage ||
				pageId === live.parentPageId ||
				recordedIds.has(pageId); // moved, and recorded under its new path
			if (isObsolete) delete this.history.publishedPages[path];
			// Keep tracking the page under its old path while its new use is not
			// settled: the note moved but has not been published from its new path,
			// or the folder it was the landing note of has not been written since. An orphan
			// that is still here after an earlier publish is settled.
			else if (!live.pageIds.has(pageId) && (record.isOrphan || !live.isFolderPending(path))) {
				orphans.add(pageId);
				record.isOrphan = true;
				record.hash = ""; // someone can remove the page before the note comes back
			}
		}
		return orphans;
	}

	/**
	 * Page id → the labels the plugin applied to that page, for every page that it has
	 * published here. Keyed by page, not by note, so that they are still known after a
	 * note has moved. A moved note can leave a second record of the same page behind,
	 * so all of them count.
	 */
	ownedLabels(): Map<string, OwnedLabels> {
		const owned = new Map<string, OwnedLabels>();
		for (const [, { pageId, labels }] of this.here()) {
			const known = owned.get(pageId);
			owned.set(pageId, labels ? new Set([...(known ?? []), ...labels]) : known);
		}
		return owned;
	}
}

// ---------------------------------------------------------------------------
// Label ownership (F8)
// ---------------------------------------------------------------------------

/** The labels the plugin applied to a page, or undefined when its records do not say. */
export type OwnedLabels = ReadonlySet<string> | undefined;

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
 * Without a record of the page nobody can tell, and all that the note gives count.
 */
export function labelsToOwn(owned: OwnedLabels, current: readonly string[], remote: readonly string[]): string[] {
	return current.filter((label) => owned === undefined || owned.has(label) || !remote.includes(label));
}

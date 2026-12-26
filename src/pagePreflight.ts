/**
 * Decides which Confluence page every note and folder of a batch is written to,
 * and makes the ones that do not exist, before any text is sent.
 *
 * The library finds or makes all the pages of a batch in one pass. One page it
 * cannot have, because the title is taken or the page is gone, makes that pass
 * throw, and every note in the batch fails with it. Here such a page is taken
 * out, with the pages below it, and the rest is published.
 *
 * It also stops a note from taking over a page that belongs to another note or
 * that has nothing to do with it, which the library would do without complaint.
 *
 * Pure apart from the injected requests.
 */
import { isFolderPagePath, readablePath, type FolderTreeNode } from "./folderTree";
import { errorText } from "./text";
import { titleKey } from "./titleResolution";

export interface RemotePage {
	id: string;
	/** A number can also lead to something else, such as "blogpost" or "comment". */
	type: string;
	title: string;
	/** Root first. */
	ancestorIds: string[];
}

export interface PreflightContext {
	/** Undefined when Confluence has no such page. */
	pageById(id: string): Promise<RemotePage | undefined>;
	pageByTitle(title: string): Promise<RemotePage | undefined>;
	/** The configured parent page. Every published page is somewhere below it. */
	parentPageId: string;
	/** The pages above the configured parent page. */
	aboveParentPage: readonly string[];
	/** The note, or the made-up path of the folder, that a Confluence page belongs to, if any. */
	ownerOf(pageId: string): string | undefined;
	/** Whether the plugin knows that it has published this page before. */
	isRecorded(pageId: string): boolean;
	/** The title a note is published under in this run. */
	titleOf(path: string): string | undefined;
	/** Whether a note is only not published because it cannot be read now. */
	isUnreadable(path: string): boolean;
	/** The page id in a note that has been ignored so far, because it is from another address of Confluence. */
	foreignIdOf(path: string): string | undefined;
	/** The page of the landing note of this folder page, while that note cannot be published. */
	pageOfHeldBackLanding(path: string): string | undefined;
	/** The page of this folder page. It recurs in every batch, so it is looked up by id after the first time. */
	knownFolderPage(path: string): string | undefined;
}

export interface RefusedNote {
	path: string;
	reason: string;
	/** The note that has to be published before this one can be: it still holds the title. */
	waitsFor?: string;
	/** Its page shows what someone else wrote, so there is nothing to try again. */
	isLeftAlone?: true;
}

export interface CheckedPages {
	/**
	 * The tree without the refused pages. A page that exists carries its verified
	 * id, and one that has gone from Confluence has lost its old one.
	 */
	tree: FolderTreeNode;
	/** Every note taken out. Folder pages without a note are only named in the reasons. */
	refused: RefusedNote[];
	/**
	 * Notes that are one level too high in the tree, because their page still has the
	 * title of the folder around them. Once they are published the folder can be.
	 */
	lifted: string[];
}

type Refusal = Omit<RefusedNote, "path">;
/** The page to write to (undefined: there is none yet), or why there can be none. */
type Outcome = { pageId: string | undefined } | Refusal;

function sameTitle(title: string, other: string): string {
	return `"${title}" is also the title of "${other}", and titles are unique in a Confluence space. Change one of them.`;
}

/** Why a page id in a note cannot be used, whatever page it is. */
function refusedId(id: string, path: string, context: PreflightContext): Refusal | undefined {
	const owner = context.ownerOf(id);
	if (owner !== undefined && owner !== path) {
		return {
			reason:
				`Its connie-page-id, ${id}, belongs to "${readablePath(owner)}". ` +
				"If this note is a copy, remove connie-page-id from it, and it gets a page of its own.",
		};
	}
	if (id === context.parentPageId || context.aboveParentPage.includes(id)) {
		return {
			reason:
				`Its connie-page-id, ${id}, is the parent page or a page above it, so it cannot be published below that page. ` +
				"Choose another parent page, or remove connie-page-id from the note, and it gets a page of its own.",
		};
	}
	return undefined;
}

/**
 * Whether a page id in a note leads to a page that has nothing to do with it. That
 * happens when the id is from another Confluence and the records of it are gone.
 */
function isUnrelated(page: RemotePage, file: FolderTreeNode["file"], context: PreflightContext): boolean {
	return (
		page.title !== file.pageTitle &&
		!page.ancestorIds.includes(context.parentPageId) &&
		!context.isRecorded(page.id) &&
		file.frontmatter["connie-dont-change-parent-page"] !== true
	);
}

/** Decide between the page that a note has now, if any, and the one that has its title. */
function choosePage(
	file: FolderTreeNode["file"],
	known: RemotePage | undefined,
	holder: RemotePage | undefined,
	context: PreflightContext,
): Outcome {
	const { absoluteFilePath: path, pageTitle: title } = file;
	if (holder === undefined || holder.id === known?.id) return { pageId: known?.id };
	if (holder.id === context.parentPageId) {
		return { reason: `"${title}" is the title of the parent page itself. Give this note another title.` };
	}
	const owner = context.ownerOf(holder.id);
	// The address in the settings has changed, but the number and the title in the note
	// still fit together, so this is the same Confluence.
	if (owner === undefined && context.foreignIdOf(path) === holder.id) return { pageId: holder.id };
	if (!holder.ancestorIds.includes(context.parentPageId)) {
		return {
			reason:
				`The title "${title}" is already used by Confluence page ${holder.id}, which is not under the parent page. ` +
				"Titles are unique in a space: give this note another title, or move or rename that page.",
		};
	}

	if (owner === undefined || owner === path) {
		if (known) {
			return {
				reason:
					`The title "${title}" is already used by Confluence page ${holder.id}, which no published note belongs to. ` +
					"Delete or rename that page, or give this note another title.",
			};
		}
		return { pageId: holder.id };
	}
	const ownerTitle = context.titleOf(owner);
	if (isFolderPagePath(owner) || (ownerTitle !== undefined && titleKey(ownerTitle) === titleKey(title))) {
		return { reason: sameTitle(title, readablePath(owner)) };
	}
	if (ownerTitle === undefined) {
		return {
			reason:
				`The title "${title}" is used by the page of "${owner}", which is not published now. ` +
				(context.isUnreadable(owner)
					? "Mend that note, or wait until Obsidian has indexed it, and publish again."
					: "Choose another title here, or put connie-publish: false into that note, which gives its page up."),
		};
	}
	return {
		reason:
			`The title "${title}" is still used by the page of "${owner}", which has not been published under its new title yet. ` +
			"If the two notes have swapped titles, give one of them a third title, publish, and change it back.",
		waitsFor: owner,
	};
}

/** Decide which page a note or folder is written to. */
async function findPage(file: FolderTreeNode["file"], context: PreflightContext): Promise<Outcome> {
	const { absoluteFilePath: path, pageTitle: title } = file;
	const pageId = file.pageId ?? context.knownFolderPage(path);
	// The folder keeps the page of its landing note, and that keeps its text and title.
	const heldBack = context.pageOfHeldBackLanding(path);
	if (heldBack !== undefined && (await context.pageById(heldBack))?.type === "page") return { pageId: heldBack };

	const refusal = pageId && refusedId(String(pageId), path, context);
	if (refusal) return refusal;

	const known = pageId ? await context.pageById(String(pageId)) : undefined;
	if (known && known.type !== "page") {
		return {
			reason:
				`Its connie-page-id, ${known.id}, is a ${known.type} in Confluence and not a page. ` +
				"Remove connie-page-id from this note, and it gets a page of its own.",
		};
	}
	if (known && isUnrelated(known, file, context)) {
		return {
			reason:
				`Its connie-page-id, ${known.id}, is the page "${known.title}", which is not under the parent page and was not published from here. ` +
				"If the number is from another Confluence, remove connie-page-id. If it is the right page, move it under the parent page first.",
		};
	}
	if (known?.title === title) return { pageId: known.id };
	return choosePage(file, known, await context.pageByTitle(title), context);
}

function pagesBelow(node: FolderTreeNode): FolderTreeNode[] {
	return node.children.flatMap((child) => [child, ...pagesBelow(child)]);
}

/** Refuse a page and every page below it. */
function refuseBranch(node: FolderTreeNode, refusal: Refusal): RefusedNote[] {
	const reason = `Its folder page "${node.file.pageTitle}" cannot be published. ${refusal.reason}`;
	return [
		{ path: node.file.absoluteFilePath, ...refusal },
		...pagesBelow(node).map(({ file }) => ({ path: file.absoluteFilePath, ...refusal, reason })),
	].filter(({ path }) => !isFolderPagePath(path));
}

/** Look every page of a batch up, and take out those that cannot be published. */
export async function checkPages(root: FolderTreeNode, context: PreflightContext): Promise<CheckedPages> {
	const outcomes = new Map<FolderTreeNode, Outcome>();
	const pathByTitle = new Map<string, string>();
	await Promise.all(
		pagesBelow(root).map(async (node) => {
			const { absoluteFilePath: path, pageTitle: title } = node.file;
			const other = pathByTitle.get(titleKey(title));
			if (other !== undefined) {
				outcomes.set(node, { reason: sameTitle(title, readablePath(other)) });
				return;
			}
			pathByTitle.set(titleKey(title), path);
			try {
				outcomes.set(node, await findPage(node.file, context));
			} catch (error) {
				outcomes.set(node, { reason: `Could not look up its page in Confluence. ${errorText(error)}` });
			}
		}),
	);

	const refused: RefusedNote[] = [];
	const lifted: string[] = [];
	const keep = (node: FolderTreeNode): FolderTreeNode[] => {
		const outcome = outcomes.get(node) as Outcome;
		if (!("reason" in outcome)) {
			return [{ ...node, file: { ...node.file, pageId: outcome.pageId }, children: node.children.flatMap(keep) }];
		}
		// A README that was given another name is now a note below a folder that wants
		// the title its page still has. Publish the note first, in place of the folder.
		const holder = pagesBelow(node).find(({ file }) => file.absoluteFilePath === outcome.waitsFor);
		const inItsPlace = holder ? keep(holder) : [];
		if (holder && inItsPlace.length > 0) lifted.push(holder.file.absoluteFilePath);
		const decided = new Set((holder ? [holder, ...pagesBelow(holder)] : []).map(({ file }) => file.absoluteFilePath));
		refused.push(...refuseBranch(node, outcome).filter(({ path }) => !decided.has(path)));
		return inItsPlace;
	};
	return { tree: { ...root, children: root.children.flatMap(keep) }, refused, lifted };
}

/**
 * Make the pages that a checked tree has no id for, parents first.
 *
 * @param create makes an empty page and returns its id.
 */
export async function createMissingPages(
	root: FolderTreeNode,
	parentPageId: string,
	create: (file: FolderTreeNode["file"], parentId: string) => Promise<string>,
): Promise<Pick<CheckedPages, "tree" | "refused">> {
	const refused: RefusedNote[] = [];
	const complete = async (node: FolderTreeNode, parentId: string): Promise<FolderTreeNode[]> => {
		let pageId = node.file.pageId;
		try {
			pageId ??= await create(node.file, parentId);
		} catch (error) {
			refused.push(...refuseBranch(node, { reason: `Could not create its page in Confluence. ${errorText(error)}` }));
			return [];
		}
		return [{ ...node, file: { ...node.file, pageId }, children: await completeAll(node.children, pageId) }];
	};
	const completeAll = async (nodes: FolderTreeNode[], parentId: string) =>
		(await Promise.all(nodes.map((node) => complete(node, parentId)))).flat();
	return { tree: { ...root, children: await completeAll(root.children, parentPageId) }, refused };
}

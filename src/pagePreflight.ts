/**
 * Looks up every page of a batch in Confluence before anything is written.
 *
 * The library finds or creates all the pages of a batch in one pass. One page it
 * cannot have, because the title is taken or the page is gone, makes that pass
 * throw, and every note in the batch fails with it. This finds those pages first
 * and takes them out, with the pages below them, so the rest is published.
 *
 * It also stops a note from taking over a page that belongs to another note,
 * which the library would do without complaint.
 *
 * Pure apart from the injected lookups.
 */
import { isFolderPagePath, type FolderTreeNode } from "./folderTree";
import { errorText } from "./text";

export interface RemotePage {
	id: string;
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
	/** The note a Confluence page belongs to, if any. */
	ownerOf(pageId: string): string | undefined;
	/** The title a note is published under in this run. */
	titleOf(path: string): string | undefined;
}

export interface RefusedNote {
	path: string;
	reason: string;
	/** The note that has to be published before this one can be: it still holds the title. */
	waitsFor?: string;
}

export interface PreflightResult {
	/**
	 * The tree without the refused pages. A page that exists carries its verified
	 * id, and one that has gone from Confluence has lost its old one.
	 */
	tree: FolderTreeNode;
	/** Every note taken out. Folder pages without a note are only named in the reasons. */
	refused: RefusedNote[];
}

type Refusal = Omit<RefusedNote, "path">;
/** The page to write to (undefined: create one), or why there is none. */
type Outcome = { pageId: string | undefined } | Refusal;

function takenTitle(title: string, holder: RemotePage, path: string, context: PreflightContext): Refusal | undefined {
	if (holder.id === context.parentPageId) {
		return { reason: `"${title}" is the title of the parent page itself. Give this note another title.` };
	}
	if (!holder.ancestorIds.includes(context.parentPageId)) {
		return {
			reason:
				`The title "${title}" is already used by Confluence page ${holder.id}, which is not under the parent page. ` +
				"Titles are unique in a space: give this note another title, or move or rename that page.",
		};
	}
	const owner = context.ownerOf(holder.id);
	if (owner === undefined || owner === path) return undefined;
	if (context.titleOf(owner) === title) return { reason: sameTitle(title, owner) };
	return {
		reason:
			`The title "${title}" is still used by the page of "${owner}", which has not been published under its new title yet. ` +
			"If the two notes have swapped titles, give one of them a third title, publish, and change it back.",
		waitsFor: owner,
	};
}

function sameTitle(title: string, other: string): string {
	return `"${title}" is also the title of "${other}", and titles are unique in a Confluence space. Change one of them.`;
}

/** Decide which page a note or folder is written to. */
async function findPage(file: FolderTreeNode["file"], context: PreflightContext): Promise<Outcome> {
	const { absoluteFilePath: path, pageTitle: title, pageId: knownId } = file;
	const owner = knownId && context.ownerOf(String(knownId));
	if (owner && owner !== path) {
		return {
			reason:
				`Its connie-page-id, ${knownId}, belongs to "${owner}". ` +
				"If this note is a copy, remove connie-page-id from it, and it gets a page of its own.",
		};
	}
	const known = knownId ? await context.pageById(String(knownId)) : undefined;
	// Blog posts may share a title, and have no place in the page tree.
	if (known?.title === title || file.contentType === "blogpost") return { pageId: known?.id };

	const holder = await context.pageByTitle(title);
	const refusal = holder && holder.id !== known?.id ? takenTitle(title, holder, path, context) : undefined;
	return refusal ?? { pageId: known?.id ?? holder?.id };
}

function pagesBelow(node: FolderTreeNode): FolderTreeNode[] {
	return node.children.flatMap((child) => [child, ...pagesBelow(child)]);
}

export async function checkPages(root: FolderTreeNode, context: PreflightContext): Promise<PreflightResult> {
	const outcomes = new Map<FolderTreeNode, Outcome>();
	const pathByTitle = new Map<string, string>();
	await Promise.all(
		pagesBelow(root).map(async (node) => {
			const { absoluteFilePath: path, pageTitle: title } = node.file;
			const other = pathByTitle.get(title);
			if (other !== undefined) {
				outcomes.set(node, { reason: sameTitle(title, other) });
				return;
			}
			pathByTitle.set(title, path);
			try {
				outcomes.set(node, await findPage(node.file, context));
			} catch (error) {
				outcomes.set(node, { reason: `Could not look up its page in Confluence. ${errorText(error)}` });
			}
		}),
	);

	const refused: RefusedNote[] = [];
	const refuse = (node: FolderTreeNode, refusal: Refusal) => {
		const path = node.file.absoluteFilePath;
		if (!isFolderPagePath(path)) refused.push({ path, ...refusal });
	};
	const keep = (node: FolderTreeNode): FolderTreeNode[] => {
		const outcome = outcomes.get(node) as Outcome;
		if ("reason" in outcome) {
			refuse(node, outcome);
			for (const page of pagesBelow(node)) {
				refuse(page, {
					...outcome,
					reason: `Its folder page "${node.file.pageTitle}" cannot be published. ${outcome.reason}`,
				});
			}
			return [];
		}
		return [{ ...node, file: { ...node.file, pageId: outcome.pageId }, children: node.children.flatMap(keep) }];
	};
	return { tree: { ...root, children: root.children.flatMap(keep) }, refused };
}

/**
 * Decides where the links on one page go: the Confluence page of another note,
 * a file attached to this page, or nowhere.
 *
 * It says what is wrong with a link but reports nothing itself, because only the
 * caller knows how the link reads on the page. Pure: the vault is passed in, so
 * the rules can be tested without Obsidian.
 */
import { isLandingFileName } from "./folderTree";
import type { DiagnosticKind } from "./diagnostics";
import type { LinkDestination, LinkProblem, PageLinks } from "./linkSyntax";
import { baseName, resolveRelativePath, splitPath } from "./paths";
import type { PublishIndex } from "./publishIndex";
import type { ObsidianPluginSettings } from "./settings";
import { shortHash } from "./text";

/** What following a link needs to know about the vault. */
export interface VaultLinks {
	/** The file Obsidian opens for a link written in `sourcePath`. */
	targetOf(linkpath: string, sourcePath: string): string | undefined;
	kindOf(path: string): "file" | "folder" | undefined;
	/** The author chose not to publish this note. */
	isExcluded(path: string): boolean;
	/** The headings in a note, as written, or undefined when they are not known. */
	headingsOf(path: string): readonly string[] | undefined;
}

/** One file to upload as an attachment of one page. */
export interface AttachmentRequest {
	/** Vault path of the source file. */
	vaultPath: string;
	/** Name the attachment is stored (and referenced) under on the page. */
	filename: string;
}

type LinkSettings = Pick<ObsidianPluginSettings, "folderToPublish" | "attachLinkedFiles">;

const NOTE_EXTENSION = /\.md$/i;

function text(kind: DiagnosticKind, detail?: string): LinkDestination {
	return { kind: "text", problem: { kind, detail } };
}

export class LinkResolver implements PageLinks {
	/** Attachment name → vault path, for every file this page links to so far. */
	private readonly attachmentNames = new Map<string, string>();
	/** Vault path of every image on this page. Complete once its links have been resolved. */
	readonly images = new Set<string>();

	constructor(
		private readonly sourcePath: string,
		private readonly index: PublishIndex,
		private readonly vault: VaultLinks,
		private readonly settings: LinkSettings,
	) {}

	/**
	 * The files this page needs as attachments (F4c), such as a script or a schema. Complete
	 * once its links have been resolved. Images are not here: the library uploads them, under
	 * names of its own.
	 */
	get attachments(): AttachmentRequest[] {
		return [...this.attachmentNames].map(([filename, vaultPath]) => ({ vaultPath, filename }));
	}

	get headings(): readonly string[] | undefined {
		return this.vault.headingsOf(this.sourcePath);
	}

	image(target: string): string | undefined {
		const relative = resolveRelativePath(this.sourcePath, target);
		const path = this.vault.kindOf(relative) === "file" ? relative : this.vault.targetOf(target, this.sourcePath);
		if (path !== undefined) this.images.add(path);
		return path;
	}

	wikilink(target: string): LinkDestination {
		const opened = this.vault.targetOf(target, this.sourcePath);
		if (opened !== undefined && !NOTE_EXTENSION.test(opened)) return this.file(opened);
		return this.note(target);
	}

	relativeLink(target: string): LinkDestination {
		if (target.startsWith("/")) return this.absoluteLink(target);
		const path = resolveRelativePath(this.sourcePath, target);
		const namesNote = NOTE_EXTENSION.test(target);
		if (!namesNote) {
			const kind = this.vault.kindOf(path);
			if (kind === "folder") return this.folder(path);
			if (kind === "file") return this.file(path);
		}
		// Written as a path from this page, the way every Markdown tool reads it.
		const notePath = namesNote ? path : `${path}.md`;
		if (this.vault.kindOf(notePath) === "file") return this.published(notePath) ?? text(this.whyNotPublished(notePath));
		// Obsidian also accepts a path from the vault root or a bare file name.
		const name = target.replace(NOTE_EXTENSION, "").trim();
		if (name && (namesNote || name.includes("/") || this.vault.targetOf(name, this.sourcePath))) {
			return this.wikilink(name);
		}
		return text("target-not-in-vault");
	}

	/**
	 * The page of the note that `target` names, by file name or path.
	 *
	 * When Obsidian's own choice is not published, the one published note of the
	 * same name is used instead (F4a): where drafts and published notes share
	 * names, that is far more likely to be what the author meant.
	 */
	note(target: string): LinkDestination {
		const opened = this.vault.targetOf(target, this.sourcePath);
		const openedPage = opened === undefined ? undefined : this.published(opened);
		const isPath = target.includes("/");
		if (openedPage && isPath) return openedPage;

		const stem = (target.split("/").pop() ?? "").replace(NOTE_EXTENSION, "").trim();
		// Any folder can have an index or a README, so one that is elsewhere is not
		// what a path to this one meant.
		const namesakes = isPath && isLandingFileName(stem, "") ? [] : this.index.pathsNamed(stem);
		if (namesakes.length > 1) {
			const problem: LinkProblem = { kind: "ambiguous-stem-unresolved", detail: namesakes.join(", ") };
			return openedPage ? { ...openedPage, problem } : { kind: "text", problem };
		}
		if (openedPage) return openedPage;
		const [only] = namesakes;
		const rescued =
			only === undefined ? undefined : this.published(only, { kind: "ambiguous-stem-resolved", detail: only });
		return rescued ?? text(this.whyNotPublished(opened));
	}

	private published(path: string, problem?: LinkProblem): (LinkDestination & { kind: "page" }) | undefined {
		const title = this.index.titleOf(path);
		return title === undefined ? undefined : { kind: "page", title, headings: this.vault.headingsOf(path), problem };
	}

	private whyNotPublished(path: string | undefined): DiagnosticKind {
		if (path === undefined) return "target-not-in-vault";
		return this.vault.isExcluded(path) ? "target-excluded" : "target-not-published";
	}

	private folder(path: string): LinkDestination {
		const title = this.index.titleOfFolder(path);
		return title === undefined ? text("folder-not-published") : { kind: "page", title };
	}

	/**
	 * A file that is not a note (F4c). A link to it leads nowhere unless it is attached to the
	 * page. The exclusion patterns are about pages, so they do not stop it.
	 */
	private file(path: string): LinkDestination {
		if (!this.settings.attachLinkedFiles) return text("asset-link-dropped");
		return { kind: "attachment", filename: this.attachmentName(path) };
	}

	/**
	 * The name of the file itself, because a reader sees it in the list of attachments. Names
	 * are unique on a page, so another file of that name gets a code from its path in front.
	 */
	private attachmentName(path: string): string {
		const isTaken = (name: string) => (this.attachmentNames.get(name) ?? path) !== path;
		let name = baseName(path);
		if (isTaken(name)) name = `${shortHash(path)}-${name}`;
		while (isTaken(name)) name = `_${name}`; // two paths with the same code
		this.attachmentNames.set(name, path);
		return name;
	}

	/** "/topics/radar/index.md": from the publish folder, else from the vault root (F4d). */
	private absoluteLink(target: string): LinkDestination {
		const path = `${splitPath(target).join("/").replace(NOTE_EXTENSION, "")}.md`;
		const fromFolder = [...splitPath(this.settings.folderToPublish), path].join("/");
		return this.published(fromFolder) ?? this.published(path) ?? text("absolute-link-unresolved");
	}
}

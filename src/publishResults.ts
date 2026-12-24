import type { UploadAdfFileResult } from "@markdown-confluence/lib";
import type { TitleRename } from "./publishIndex";
import type { Diagnostic } from "./diagnostics";

export type DeletedNoteAction = "off" | "report" | "trash";

export interface FailedFile {
	fileName: string;
	reason: string;
}

export interface OrphanSummary {
	action: Exclude<DeletedNoteAction, "off">;
	/** Every page whose source note is gone, including the ones listed below. */
	ids: string[];
	/** Pages this publish moved to the trash. */
	removed: string[];
	/** Pages that were already missing from Confluence. */
	alreadyGone: string[];
	/** Blog posts, which earlier versions published. They stay in Confluence and are no longer tracked. */
	blogPosts: string[];
	/** Pages Confluence refused to trash. The next publish tries again. */
	failed: string[];
	/** The removal limit, when it stopped this publish from trashing anything. */
	blockedByLimit?: number;
}

export interface UploadResults {
	errorMessage: string | null;
	failedFiles: FailedFile[];
	filesUploadResult: UploadAdfFileResult[];
	renamedFiles: readonly TitleRename[];
	/** Count of notes skipped as unchanged. */
	skipped?: number;
	/** Something about the whole publish that looks wrong, though it did not fail. */
	warning?: string;
	/** Result of handling pages whose source note was removed, if any. */
	orphansHandled?: OrphanSummary | null;
	/** Everything the author has to look at that is not the failure of one note (F5). */
	diagnostics?: Diagnostic[];
}

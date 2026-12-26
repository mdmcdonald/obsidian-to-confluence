/**
 * What the author has to know or act on (F5): a link that leads nowhere, a folder with
 * two landing notes, a page that could not be moved. The window with the results and
 * the report of a check (F6) both show these.
 */
import { groupBy } from "./collections";

interface DiagnosticRule {
	/**
	 * A link that points at the wrong page, or a page that cannot be published, is
	 * an error; a link that becomes readable plain text is a warning.
	 */
	severity: "error" | "warning";
	/** One-line summary for the report and the modal. */
	label: string;
}

/** Every kind of diagnostic, in report order. */
export const DIAGNOSTICS = {
	"target-not-in-vault": { severity: "warning", label: "Link target not found in the vault" },
	"target-excluded": { severity: "warning", label: "Link target is excluded from publishing" },
	"target-not-published": { severity: "warning", label: "Link target is not published" },
	"ambiguous-stem-resolved": { severity: "warning", label: "Link went to the only published note of that name" },
	"ambiguous-stem-unresolved": { severity: "error", label: "Ambiguous link — several published notes of that name" },
	"folder-not-published": { severity: "warning", label: "Folder link has no published folder page" },
	"asset-link-dropped": { severity: "warning", label: "Link to a file rendered as plain text" },
	"absolute-link-unresolved": { severity: "warning", label: "Absolute path did not resolve to a published page" },
	"heading-not-found": { severity: "warning", label: "Linked heading does not exist, so the link leads to the page" },
	"embed-not-supported": { severity: "warning", label: "Embedded note or file shown as a link" },
	"image-not-found": { severity: "error", label: "Image not found in the vault" },
	"not-converted": { severity: "error", label: "Note cannot be published, because converting it failed" },
	"diagram-not-drawn": { severity: "error", label: "Diagram shown as its source, because it could not be drawn" },
	"content-dropped": {
		severity: "error",
		label: "Text missing from the page, because Confluence cannot nest it there",
	},
	"address-not-supported": {
		severity: "warning",
		label: "Link shown as text, because its address does not work in Confluence",
	},
	"comment-not-closed": { severity: "warning", label: "Comment without an end, which hides all the text after it" },
	"block-ref-dropped": { severity: "warning", label: "Block reference dropped (no Confluence equivalent)" },
	"landing-conflict": { severity: "error", label: "Folder has more than one landing note" },
	"title-truncated": { severity: "warning", label: "Title shortened to fit Confluence's 255-character limit" },
	"root-landing-refused": { severity: "warning", label: "No root landing note written into the parent page" },
	"parent-page-outdated": {
		severity: "warning",
		label: "Parent page still shows a note that is not published there any more",
	},
	"note-unreadable": { severity: "error", label: "Note not published, because it or its properties cannot be read" },
	"note-not-a-page": { severity: "error", label: "Note not published, because it is not meant to be a page" },
	"page-id-not-saved": { severity: "error", label: "Page number could not be written into the note" },
	"attachment-failed": { severity: "error", label: "Linked file could not be attached to the page" },
	"page-not-moved": { severity: "error", label: "Page is not under the page of its folder" },
	"setting-unusable": { severity: "error", label: "Setting could not be used" },
} satisfies Record<string, DiagnosticRule>;

export type DiagnosticKind = keyof typeof DIAGNOSTICS;

export const DIAGNOSTIC_KINDS = Object.keys(DIAGNOSTICS) as DiagnosticKind[];

export interface Diagnostic {
	kind: DiagnosticKind;
	/** Vault path of the note, or in brackets what else has the problem, such as "(settings)". */
	sourcePath: string;
	/** What the problem is about: a link target, a folder, a title or a setting. */
	subject: string;
	/** What else the author needs to know, such as the text of the link or an error message. */
	detail?: string;
}

export function makeDiagnostic(kind: DiagnosticKind, sourcePath: string, subject: string, detail?: string): Diagnostic {
	return { kind, sourcePath, subject, ...(detail !== undefined ? { detail } : {}) };
}

export function isError({ kind }: Diagnostic): boolean {
	return DIAGNOSTICS[kind].severity === "error";
}

/** Count diagnostics per kind. Every kind is present, so callers can render 0s. */
export function summariseDiagnostics(diagnostics: readonly Diagnostic[]): Record<DiagnosticKind, number> {
	const summary = {} as Record<DiagnosticKind, number>;
	for (const kind of DIAGNOSTIC_KINDS) summary[kind] = 0;
	for (const d of diagnostics) summary[d.kind]++;
	return summary;
}

export interface PageDiagnosticCount {
	sourcePath: string;
	errors: number;
	warnings: number;
	diagnostics: Diagnostic[];
}

/**
 * Group diagnostics by source page, worst first (most errors, then most
 * warnings, then path) — the ordering the completion modal shows.
 */
export function rankPagesByDiagnostics(diagnostics: readonly Diagnostic[]): PageDiagnosticCount[] {
	const pages = [...groupBy(diagnostics, ({ sourcePath }) => sourcePath)].map(([sourcePath, own]) => {
		const errors = own.filter(isError).length;
		return { sourcePath, errors, warnings: own.length - errors, diagnostics: own };
	});
	return pages.sort(
		(a, b) => b.errors - a.errors || b.warnings - a.warnings || a.sourcePath.localeCompare(b.sourcePath),
	);
}

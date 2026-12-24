/**
 * Typed link/title diagnostics (F5).
 *
 * Anything a user has to act on — a link that could not be resolved, a folder
 * with two landing candidates, a title that had to be shortened — is DATA, not
 * a console line: it is aggregated per page, shown in the completion modal and
 * written into the dry-run report (F6).
 *
 * Pure and dependency-free so both the preprocessing passes and the tests can
 * import it without pulling in Obsidian.
 */

export type DiagnosticSeverity = "error" | "warning";

interface DiagnosticRule {
	/**
	 * A link that points at the wrong page, or a page that cannot be published, is
	 * an error; a link that becomes readable plain text is a warning.
	 */
	severity: DiagnosticSeverity;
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
	"block-ref-dropped": { severity: "warning", label: "Block reference dropped (no Confluence equivalent)" },
	"landing-conflict": { severity: "error", label: "Folder has more than one landing-file candidate" },
	"title-truncated": { severity: "warning", label: "Title shortened to fit Confluence's 255-character limit" },
	"title-not-unique": { severity: "error", label: "Title is the same as another published note's" },
	"root-landing-refused": { severity: "warning", label: "Root landing not written into the parent page" },
	"properties-unreadable": { severity: "error", label: "Note not published, because its properties cannot be read" },
	"attachment-failed": { severity: "error", label: "Linked file could not be attached to the page" },
	"page-not-moved": { severity: "error", label: "Page is not under the page of its folder" },
	"settings-file-unusable": { severity: "error", label: "File named in the settings could not be used" },
} satisfies Record<string, DiagnosticRule>;

export type LinkDiagnosticKind = keyof typeof DIAGNOSTICS;

export const DIAGNOSTIC_KINDS = Object.keys(DIAGNOSTICS) as LinkDiagnosticKind[];

export interface LinkDiagnostic {
	kind: LinkDiagnosticKind;
	severity: DiagnosticSeverity;
	/** Vault path of the page the diagnostic was raised from. */
	sourcePath: string;
	/** The link target / folder / title the diagnostic is about. */
	target: string;
	/** The link text shown to the reader, or other detail, when it differs from the target. */
	display?: string;
}

/** Build a diagnostic with its kind's severity. */
export function makeDiagnostic(
	kind: LinkDiagnosticKind,
	sourcePath: string,
	target: string,
	display?: string,
): LinkDiagnostic {
	return {
		kind,
		severity: DIAGNOSTICS[kind].severity,
		sourcePath,
		target,
		...(display !== undefined ? { display } : {}),
	};
}

/** Count diagnostics per kind. Every kind is present, so callers can render 0s. */
export function summariseDiagnostics(diagnostics: readonly LinkDiagnostic[]): Record<LinkDiagnosticKind, number> {
	const summary = {} as Record<LinkDiagnosticKind, number>;
	for (const kind of DIAGNOSTIC_KINDS) summary[kind] = 0;
	for (const d of diagnostics) summary[d.kind]++;
	return summary;
}

export interface PageDiagnosticCount {
	sourcePath: string;
	errors: number;
	warnings: number;
	diagnostics: LinkDiagnostic[];
}

/**
 * Group diagnostics by source page, worst first (most errors, then most
 * warnings, then path) — the ordering the completion modal shows.
 */
export function rankPagesByDiagnostics(diagnostics: readonly LinkDiagnostic[]): PageDiagnosticCount[] {
	const byPage = new Map<string, PageDiagnosticCount>();
	for (const d of diagnostics) {
		let entry = byPage.get(d.sourcePath);
		if (!entry) {
			entry = { sourcePath: d.sourcePath, errors: 0, warnings: 0, diagnostics: [] };
			byPage.set(d.sourcePath, entry);
		}
		entry.diagnostics.push(d);
		if (d.severity === "error") entry.errors++;
		else entry.warnings++;
	}
	return [...byPage.values()].sort(
		(a, b) => b.errors - a.errors || b.warnings - a.warnings || a.sourcePath.localeCompare(b.sourcePath),
	);
}

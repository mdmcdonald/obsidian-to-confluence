/**
 * "Check Confluence links and titles" (F6): everything a publish does up to the
 * network. It works out every title, folder and link, converts every note, and lists
 * what it found in one Markdown note. Nothing is uploaded and no note is changed.
 */
import type ObsidianAdaptor from "./adaptors/obsidian";
import type { FolderTitleOrigin, LandingConflict } from "./folderTree";
import {
	DIAGNOSTIC_KINDS,
	DIAGNOSTICS,
	makeDiagnostic,
	summariseDiagnostics,
	type Diagnostic,
	type DiagnosticKind,
} from "./diagnostics";
import { NOT_PUBLISHED_REASON } from "./publishFilter";
import type { FolderTitle, TitleRename } from "./publishIndex";
import type { ObsidianPluginSettings } from "./settings";
import { errorText } from "./text";

interface LabelCount {
	label: string;
	count: number;
}

export interface DryRunInput {
	/** Empty for the whole vault. */
	folderToPublish: string;
	/** ISO timestamp. */
	generatedAt: string;
	counts: {
		publishablePages: number;
		folderPages: number;
		excludedByPattern: number;
		/** Notes with `connie-publish: false`. */
		optedOut: number;
	};
	/** Notes a pattern matches that `connie-publish: true` publishes anyway. */
	overruledExclusions: string[];
	/** The note whose text would replace that of the parent page. */
	rootLanding?: string;
	renames: readonly TitleRename[];
	landingConflicts: LandingConflict[];
	folderTitles: Pick<FolderTitle, "relPath" | "title" | "origin">[];
	diagnostics: Diagnostic[];
	labels: {
		/** Number of distinct labels over all pages. */
		distinct: number;
		/** Labels of tags that are not in the vocabulary. */
		dropped: LabelCount[];
		/** The most frequent labels. */
		top: LabelCount[];
	};
}

/** Everything `plugin.runDryRun()` hands back. */
export interface DryRunResult extends DryRunInput {
	/** Vault path the report was written to (empty if writing failed). */
	reportPath: string;
	/** Rendered markdown, so a caller can inspect it without reading the vault. */
	report: string;
}

function byCount(labels: ReadonlyMap<string, number>): LabelCount[] {
	return [...labels]
		.map(([label, count]) => ({ label, count }))
		.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

const TOP_LABELS = 30;

/**
 * Prepare every note as a publish would, and collect what there is to say about it.
 *
 * @param settings as returned by `runSettings`.
 */
export async function checkNotes(adaptor: ObsidianAdaptor, settings: ObsidianPluginSettings): Promise<DryRunInput> {
	// Whether the root landing note may be written into the parent page takes the network to
	// find out, and so does the title of that page.
	const paths = await adaptor.computePublishContext(settings.publishRootLanding ? "the parent page" : undefined);
	for (const path of adaptor.notIndexed()) {
		adaptor.recordDiagnostic(makeDiagnostic("note-unreadable", path, NOT_PUBLISHED_REASON["not-indexed"]));
	}
	for (const path of paths) {
		try {
			await adaptor.checkNote(path);
		} catch (error) {
			adaptor.recordDiagnostic(makeDiagnostic("not-converted", path, errorText(error)));
		}
	}
	const { excluded, optedOut, overruled } = adaptor.getExclusions();
	const { index } = adaptor;
	const folderTitles = index.folderTitles();
	const labels = byCount(adaptor.getAllDerivedLabels());
	return {
		folderToPublish: settings.folderToPublish,
		generatedAt: new Date().toISOString(),
		counts: {
			publishablePages: paths.length,
			folderPages: folderTitles.length,
			excludedByPattern: excluded,
			optedOut,
		},
		overruledExclusions: overruled,
		rootLanding: index.rootLanding,
		renames: index.renames,
		landingConflicts: index.landingConflicts(),
		folderTitles,
		diagnostics: adaptor.getDiagnostics(),
		labels: {
			distinct: labels.length,
			dropped: byCount(adaptor.getDroppedLabelCounts()),
			top: labels.slice(0, TOP_LABELS),
		},
	};
}

/** Escape the pipe characters that would break a markdown table cell. */
function cell(value: string): string {
	return value.replace(/\|/g, "\\|").replace(/\n+/g, " ");
}

function renderSummary(input: DryRunInput, summary: Record<DiagnosticKind, number>): string[] {
	const lines: string[] = ["## Summary", "", "| Measure | Count |", "| --- | ---: |"];
	lines.push(`| Publishable pages | ${input.counts.publishablePages} |`);
	lines.push(`| Folder pages | ${input.counts.folderPages} |`);
	lines.push(`| Excluded by a pattern | ${input.counts.excludedByPattern} |`);
	lines.push(`| Excluded by a pattern, but published anyway | ${input.overruledExclusions.length} |`);
	lines.push(`| Excluded by connie-publish: false | ${input.counts.optedOut} |`);
	lines.push(`| Title renames | ${input.renames.length} |`);
	lines.push(`| Landing conflicts | ${input.landingConflicts.length} |`);
	for (const kind of DIAGNOSTIC_KINDS) {
		lines.push(`| ${cell(DIAGNOSTICS[kind].label)} (\`${kind}\`) | ${summary[kind]} |`);
	}
	lines.push("");
	return lines;
}

function renderOverruledExclusions(input: DryRunInput): string[] {
	const lines: string[] = ["## Exclusions overruled by a note", ""];
	if (input.overruledExclusions.length === 0) {
		lines.push("None — no excluded note is published.", "");
		return lines;
	}
	lines.push(
		"An exclusion pattern matches these notes, but `connie-publish: true` in their",
		"properties publishes them anyway. Earlier versions of this plugin wrote that",
		"property into every note they published, so it may not be your choice. Remove it to",
		"exclude the note.",
		"",
	);
	for (const path of input.overruledExclusions) lines.push(`- \`${path}\``);
	lines.push("");
	return lines;
}

function renderRenames(input: DryRunInput): string[] {
	const lines: string[] = ["## Title renames", ""];
	if (input.renames.length === 0) {
		lines.push("None — no title had to be changed.", "");
		return lines;
	}
	lines.push(
		"Several notes have the same title, so each gets a short code that is made from its",
		"path. Give them different titles to remove the codes.",
		"",
		"| Note | Title | Published as |",
		"| --- | --- | --- |",
	);
	for (const r of input.renames) {
		lines.push(`| \`${cell(r.filePath)}\` | ${cell(r.originalTitle)} | ${cell(r.renamedTitle)} |`);
	}
	lines.push("");
	return lines;
}

function renderLandingConflicts(input: DryRunInput): string[] {
	const lines: string[] = ["## Landing conflicts", ""];
	if (input.landingConflicts.length === 0) {
		lines.push("None — every folder has at most one landing note.", "");
		return lines;
	}
	lines.push(
		"These folders have more than one note that can be the page of the folder",
		"(`index.md`, then `README.md`, then a note with the name of the folder). The first",
		"one is used. Remove or rename the others.",
		"",
	);
	for (const c of input.landingConflicts) {
		lines.push(`- \`${c.folderRelPath || "(publish root)"}\``);
		c.candidates.forEach((candidate, i) => {
			lines.push(`  ${i === 0 ? "- **used**" : "- ignored"}: \`${candidate}\``);
		});
	}
	lines.push("");
	return lines;
}

const ORIGIN_LABEL: Record<FolderTitleOrigin, string> = {
	landing: "landing note",
	segment: "folder name",
	qualified: "parent folder added, because the title is not unique",
	hash: "short code added, because the title is not unique",
};

function renderFolderTitles(input: DryRunInput): string[] {
	const lines: string[] = ["## Folder titles", ""];
	if (input.rootLanding) {
		lines.push(
			`\`${input.rootLanding}\` replaces the text of the parent page, if that page is empty or your`,
			"account was the last to edit it.",
			"",
		);
	}
	if (input.folderTitles.length === 0) {
		lines.push("No folder pages.", "");
		return lines;
	}
	lines.push("| Folder | Page title | Source |", "| --- | --- | --- |");
	for (const f of input.folderTitles) {
		lines.push(`| \`${cell(f.relPath)}\` | ${cell(f.title)} | ${ORIGIN_LABEL[f.origin]} |`);
	}
	lines.push("");
	return lines;
}

function renderDiagnostics(input: DryRunInput): string[] {
	const lines: string[] = ["## Diagnostics", ""];
	if (input.diagnostics.length === 0) {
		lines.push("None — every link and title resolved.", "");
		return lines;
	}
	const byKind = new Map<DiagnosticKind, Diagnostic[]>();
	for (const d of input.diagnostics) {
		const arr = byKind.get(d.kind) ?? [];
		arr.push(d);
		byKind.set(d.kind, arr);
	}
	for (const kind of DIAGNOSTIC_KINDS) {
		const items = byKind.get(kind);
		if (!items || items.length === 0) continue;
		lines.push(`### ${DIAGNOSTICS[kind].label} (${items.length})`, "");
		const bySource = new Map<string, Diagnostic[]>();
		for (const d of items) {
			const arr = bySource.get(d.sourcePath) ?? [];
			arr.push(d);
			bySource.set(d.sourcePath, arr);
		}
		for (const sourcePath of [...bySource.keys()].sort()) {
			lines.push(`- \`${sourcePath || "(unknown page)"}\``);
			for (const d of bySource.get(sourcePath) as Diagnostic[]) {
				const shown = d.detail && d.detail !== d.subject ? ` (${d.detail})` : "";
				lines.push(`  - ${d.sourcePath || "?"} → ${d.subject}${shown}`);
			}
		}
		lines.push("");
	}
	return lines;
}

function renderLabels(input: DryRunInput): string[] {
	const lines: string[] = ["## Label preview", ""];
	lines.push(`Distinct labels: **${input.labels.distinct}**`, "");
	if (input.labels.dropped.length > 0) {
		lines.push(`Tags that are not in the vocabulary, so not used (${input.labels.dropped.length}):`, "");
		for (const d of input.labels.dropped) lines.push(`- \`${cell(d.label)}\` × ${d.count}`);
		lines.push("");
	} else {
		lines.push("The vocabulary left out no tags.", "");
	}
	if (input.labels.top.length > 0) {
		lines.push("| Label | Pages |", "| --- | ---: |");
		for (const t of input.labels.top) lines.push(`| \`${cell(t.label)}\` | ${t.count} |`);
		lines.push("");
	}
	return lines;
}

/**
 * Render the full markdown report. Sections always appear, in a fixed order,
 * even when empty — a reader scanning for "Landing conflicts" should see
 * "None", not an absent heading.
 */
export function formatDryRunReport(input: DryRunInput): string {
	const summary = summariseDiagnostics(input.diagnostics);
	const lines: string[] = [
		"---",
		"connie-publish: false",
		"---",
		"",
		"# Confluence publish check",
		"",
		`Folder to publish: \`${input.folderToPublish || "(vault root)"}\``,
		"",
		`Generated: ${input.generatedAt}`,
		"",
		"This report is generated. Nothing was published and no note was modified.",
		"",
		...renderSummary(input, summary),
		...renderOverruledExclusions(input),
		...renderRenames(input),
		...renderLandingConflicts(input),
		...renderFolderTitles(input),
		...renderDiagnostics(input),
		...renderLabels(input),
	];
	return (
		lines
			.join("\n")
			.replace(/\n{3,}/g, "\n\n")
			.trimEnd() + "\n"
	);
}

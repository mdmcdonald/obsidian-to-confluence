/**
 * "Check Confluence links and titles" (F6): everything a publish does up to the
 * network. It works out every title, folder and link, converts every note, and lists
 * what it found in one Markdown note. Nothing is uploaded and no note is changed.
 */
import type ObsidianAdaptor from "./adaptors/obsidian";
import { breather } from "./breather";
import type { FolderTitle, FolderTitleOrigin, LandingConflict } from "./folderTree";
import { groupBy } from "./collections";
import { DIAGNOSTIC_KINDS, DIAGNOSTICS, makeDiagnostic, summariseDiagnostics, type Diagnostic } from "./diagnostics";
import { NOT_PUBLISHED_REASON } from "./publishFilter";
import type { TitleRename } from "./publishIndex";
import { PublishSet } from "./publishSet";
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
	landingConflicts: readonly LandingConflict[];
	folderTitles: FolderTitle[];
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

/** How many pages have each label, the most frequent first. */
function byCount(labels: readonly string[]): LabelCount[] {
	return [...groupBy(labels, (label) => label)]
		.map(([label, pages]) => ({ label, count: pages.length }))
		.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

const TOP_LABELS = 30;

/**
 * Prepare every note as a publish would, and collect what there is to say about it.
 *
 * @param isStopped asked before each note.
 */
export async function checkNotes(vault: ObsidianAdaptor, isStopped: () => boolean): Promise<DryRunInput> {
	const { settings } = vault;
	// Whether the root landing note may be written into the parent page takes the network to
	// find out, and so does the title of that page.
	const notes = await PublishSet.prepare(vault, settings.publishRootLanding ? "the parent page" : undefined);
	for (const path of vault.notIndexed()) {
		notes.recordDiagnostic(makeDiagnostic("note-unreadable", path, NOT_PUBLISHED_REASON["not-indexed"]));
	}
	const pause = breather();
	for (const path of notes.paths) {
		await pause();
		if (isStopped()) throw new Error("the plugin was turned off");
		if (!vault.exists(path)) continue; // moved or deleted since the check began
		try {
			await notes.checkNote(path);
		} catch (error) {
			if (vault.publishStatus(path) !== "published") continue; // withdrawn since the check began
			notes.recordDiagnostic(makeDiagnostic("not-converted", path, errorText(error)));
		}
	}
	const { excluded, optedOut, overruled } = vault.getExclusions();
	const { index, paths } = notes;
	const folderTitles = index.folderTitles();
	const labels = byCount(paths.flatMap((path) => notes.getLabelsFor(path)));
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
		landingConflicts: index.landingConflicts,
		folderTitles,
		diagnostics: notes.getDiagnostics(),
		labels: {
			distinct: labels.length,
			dropped: byCount(paths.flatMap((path) => notes.getDroppedLabelsFor(path))),
			top: labels.slice(0, TOP_LABELS),
		},
	};
}

/** A section of the report. Each block is a paragraph, a heading, or the lines of a list or a table. */
function section(title: string, ...blocks: (string | string[])[]): string {
	const texts = blocks.map((block) => (typeof block === "string" ? block : block.join("\n")));
	return [`## ${title}`, ...texts].join("\n\n");
}

function table(head: string[], alignment: string[], rows: string[][]): string[] {
	return [head, alignment, ...rows].map((cells) => `| ${cells.join(" | ")} |`);
}

/** Escape the pipe characters that would break a markdown table cell. */
function cell(value: string): string {
	return value.replace(/\|/g, "\\|").replace(/\n+/g, " ");
}

function renderSummary({ counts, diagnostics, landingConflicts, overruledExclusions, renames }: DryRunInput): string {
	const summary = summariseDiagnostics(diagnostics);
	const measures: [string, number][] = [
		["Publishable pages", counts.publishablePages],
		["Folder pages", counts.folderPages],
		["Excluded by a pattern", counts.excludedByPattern],
		["Excluded by a pattern, but published anyway", overruledExclusions.length],
		["Excluded by connie-publish: false", counts.optedOut],
		["Title renames", renames.length],
		["Landing conflicts", landingConflicts.length],
		...DIAGNOSTIC_KINDS.map((kind): [string, number] => [
			`${cell(DIAGNOSTICS[kind].label)} (\`${kind}\`)`,
			summary[kind],
		]),
	];
	const rows = measures.map(([measure, count]) => [measure, String(count)]);
	return section("Summary", table(["Measure", "Count"], ["---", "---:"], rows));
}

function renderOverruledExclusions({ overruledExclusions }: DryRunInput): string {
	const title = "Exclusions overruled by a note";
	if (overruledExclusions.length === 0) return section(title, "None — no excluded note is published.");
	return section(
		title,
		[
			"An exclusion pattern matches these notes, but `connie-publish: true` in their",
			"properties publishes them anyway. Earlier versions of this plugin wrote that",
			"property into every note they published, so it may not be your choice. Remove it to",
			"exclude the note.",
		],
		overruledExclusions.map((path) => `- \`${path}\``),
	);
}

function renderRenames({ renames }: DryRunInput): string {
	const title = "Title renames";
	if (renames.length === 0) return section(title, "None — no title had to be changed.");
	const rows = renames.map((rename) => [
		`\`${cell(rename.filePath)}\``,
		cell(rename.originalTitle),
		cell(rename.renamedTitle),
	]);
	return section(
		title,
		[
			"Several notes have the same title, so each gets a short code that is made from its",
			"path. Give them different titles to remove the codes.",
		],
		table(["Note", "Title", "Published as"], ["---", "---", "---"], rows),
	);
}

function renderLandingConflicts({ landingConflicts }: DryRunInput): string {
	const title = "Landing conflicts";
	if (landingConflicts.length === 0) return section(title, "None — every folder has at most one landing note.");
	return section(
		title,
		[
			"These folders have more than one note that can be the page of the folder",
			"(`index.md`, then `README.md`, then a note with the name of the folder). The first",
			"one is used, and none while that one cannot be read. Remove or rename the others.",
		],
		landingConflicts.flatMap(({ folderRelPath, candidates: [used, ...ignored] }) => [
			`- \`${folderRelPath || "(publish root)"}\``,
			`  - **used**: \`${used}\``,
			...ignored.map((candidate) => `  - ignored: \`${candidate}\``),
		]),
	);
}

const ORIGIN_LABEL: Record<FolderTitleOrigin, string> = {
	landing: "landing note",
	segment: "folder name",
	qualified: "parent folder added, because the title is not unique",
	hash: "short code added, because the title is not unique",
};

function renderFolderTitles({ folderTitles, rootLanding }: DryRunInput): string {
	const parentPage = [
		`\`${rootLanding}\` replaces the text of the parent page, if that page is empty or your`,
		"account was the last to edit it.",
	];
	const rows = folderTitles.map(({ relPath, title, origin }) => [
		`\`${cell(relPath)}\``,
		cell(title),
		ORIGIN_LABEL[origin],
	]);
	return section(
		"Folder titles",
		...(rootLanding ? [parentPage] : []),
		rows.length > 0 ? table(["Folder", "Page title", "Source"], ["---", "---", "---"], rows) : "No folder pages.",
	);
}

function renderDiagnostics({ diagnostics }: DryRunInput): string {
	const title = "Diagnostics";
	if (diagnostics.length === 0) return section(title, "None — every link and title resolved.");
	const byKind = groupBy(diagnostics, ({ kind }) => kind);
	const blocks = DIAGNOSTIC_KINDS.flatMap((kind) => {
		const found = byKind.get(kind) ?? [];
		if (found.length === 0) return [];
		const bySource = [...groupBy(found, ({ sourcePath }) => sourcePath)].sort(([a], [b]) => (a < b ? -1 : 1));
		const list = bySource.flatMap(([sourcePath, own]) => [
			`- \`${sourcePath}\``,
			...own.map(({ subject, detail }) => {
				const shown = detail && detail !== subject ? ` (${detail})` : "";
				return `  - ${sourcePath} → ${subject}${shown}`;
			}),
		]);
		return [`### ${DIAGNOSTICS[kind].label} (${found.length})`, list];
	});
	return section(title, ...blocks);
}

function renderLabels({ labels: { distinct, dropped, top } }: DryRunInput): string {
	const rows = top.map(({ label, count }) => [`\`${cell(label)}\``, String(count)]);
	return section(
		"Label preview",
		`Distinct labels: **${distinct}**`,
		...(dropped.length > 0
			? [
					`Tags that are not in the vocabulary, so not used (${dropped.length}):`,
					dropped.map(({ label, count }) => `- \`${cell(label)}\` × ${count}`),
				]
			: ["The vocabulary left out no tags."]),
		...(rows.length > 0 ? [table(["Label", "Pages"], ["---", "---:"], rows)] : []),
	);
}

/**
 * Render the full markdown report. Sections always appear, in a fixed order,
 * even when empty — a reader scanning for "Landing conflicts" should see
 * "None", not an absent heading.
 */
export function formatDryRunReport(input: DryRunInput): string {
	const blocks = [
		"---\nconnie-publish: false\n---",
		"# Confluence publish check",
		`Folder to publish: \`${input.folderToPublish || "(vault root)"}\``,
		`Generated: ${input.generatedAt}`,
		"This report is generated. Nothing was published and no note was modified.",
		renderSummary(input),
		renderOverruledExclusions(input),
		renderRenames(input),
		renderLandingConflicts(input),
		renderFolderTitles(input),
		renderDiagnostics(input),
		renderLabels(input),
	];
	return `${blocks.join("\n\n")}\n`;
}

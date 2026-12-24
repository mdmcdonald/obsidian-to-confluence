import { Modal, type App } from "obsidian";
import { createRoot, type Root } from "react-dom/client";
import React, { useState, type ReactNode } from "react";
import { DIAGNOSTICS, DIAGNOSTIC_KINDS, isError, rankPagesByDiagnostics, summariseDiagnostics } from "./diagnostics";
import type { Diagnostic, PageDiagnosticCount } from "./diagnostics";
import type { TitleRename } from "./publishIndex";
import type { FailedFile, OrphanSummary, PublishedNote, UploadResults } from "./publishResults";

// -- Building blocks ------------------------------------------------------------

const RED = "231, 76, 60";
const ORANGE = "230, 126, 34";
const PURPLE = "155, 89, 182";
const BLUE = "52, 152, 219";
const GREEN = "39, 174, 96";

const SMALL = { fontSize: "12px" };
const CODE = { fontFamily: "monospace", fontSize: "12px" };
const LIST = { listStyle: "none", padding: 0, ...SMALL };

/** @param colour red, green and blue. */
const Box: React.FC<{ colour: string; title: string; children?: ReactNode }> = ({ colour, title, children }) => (
	<div
		style={{
			border: `1px solid rgb(${colour})`,
			padding: "12px",
			borderRadius: "4px",
			marginBottom: "12px",
			backgroundColor: `rgba(${colour}, 0.08)`,
		}}
	>
		<h3 style={{ color: `rgb(${colour})`, marginTop: 0 }}>{title}</h3>
		{children}
	</div>
);

/** A button that shows and hides what is below it. */
const Expandable: React.FC<{ label: string; children: ReactNode }> = ({ label, children }) => {
	const [isOpen, setOpen] = useState(false);
	return (
		<>
			<button aria-expanded={isOpen} onClick={() => setOpen(!isOpen)} style={{ marginBottom: "4px" }}>
				{isOpen ? "▾" : "▸"} {label}
			</button>
			{isOpen && children}
		</>
	);
};

// -- Parts of the results ---------------------------------------------------------

const Failures: React.FC<{ files: FailedFile[]; published: number }> = ({ files, published }) => (
	<Box
		colour={RED}
		title={
			published > 0
				? `${files.length} of ${files.length + published} note(s) failed`
				: `All ${files.length} note(s) failed to publish`
		}
	>
		<ul style={LIST}>
			{files.map(({ fileName, reason }) => (
				<li key={fileName} style={{ marginBottom: "8px" }}>
					<strong>{fileName}</strong>
					<div style={{ ...CODE, whiteSpace: "pre-wrap" }}>{reason}</div>
				</li>
			))}
		</ul>
		<p style={SMALL}>The developer console has more details.</p>
	</Box>
);

function orphanHeading({ action, alreadyGone, blockedByLimit, blogPosts, ids, removed }: OrphanSummary): string {
	const present = ids.length - alreadyGone.length - blogPosts.length;
	if (blockedByLimit !== undefined) return `${present} page(s) have lost their note — none were trashed`;
	if (action === "report") return `${present} page(s) have lost their note — not removed`;
	return `${removed.length} page(s) trashed because their note is gone`;
}

/** Pages whose source note is gone, and what this publish did about them. */
const OrphanedPages: React.FC<{ summary: OrphanSummary }> = ({ summary }) => {
	const { alreadyGone, blockedByLimit, blogPosts, failed, ids, removed } = summary;
	const handled = new Set([...removed, ...failed, ...alreadyGone, ...blogPosts]);
	const lists: [string, string[]][] = [
		["Still in Confluence", ids.filter((id) => !handled.has(id))],
		["Trashed", removed],
		["Could not be trashed (tried again next time)", failed],
		["Already missing from Confluence, no longer tracked", alreadyGone],
		["Blog posts, left in Confluence and no longer tracked", blogPosts],
	];
	return (
		<Box colour={ORANGE} title={orphanHeading(summary)}>
			{blockedByLimit !== undefined && (
				<p style={SMALL}>
					That is over the safety limit of {blockedByLimit}. Check that &quot;Folder to publish&quot; is right. If the
					pages should go, raise &quot;Max pages to remove per publish&quot; and publish again.
				</p>
			)}
			{lists
				.filter(([, pageIds]) => pageIds.length > 0)
				.map(([label, pageIds]) => (
					<p key={label} style={SMALL}>
						{label}: <span style={CODE}>{pageIds.join(", ")}</span>
					</p>
				))}
		</Box>
	);
};

const PageDiagnostics: React.FC<{ page: PageDiagnosticCount }> = ({ page }) => (
	<li>
		<Expandable label={`${page.sourcePath || "(unknown page)"} — ✗${page.errors} ⚠${page.warnings}`}>
			<ul style={{ ...LIST, paddingLeft: "16px" }}>
				{page.diagnostics.map((diagnostic, index) => (
					<li key={index}>
						{isError(diagnostic) ? "✗" : "⚠"} {DIAGNOSTICS[diagnostic.kind].label}:{" "}
						<span style={CODE}>{diagnostic.subject}</span>
						{diagnostic.detail && diagnostic.detail !== diagnostic.subject ? ` (${diagnostic.detail})` : ""}
					</li>
				))}
			</ul>
		</Expandable>
	</li>
);

const PAGES_SHOWN = 10;

/** What the author has to look at. A page with a problem is usually published all the same. */
const Diagnostics: React.FC<{ diagnostics: Diagnostic[] }> = ({ diagnostics }) => {
	const summary = summariseDiagnostics(diagnostics);
	const pages = rankPagesByDiagnostics(diagnostics);
	const errors = diagnostics.filter(isError).length;
	return (
		<Box colour={PURPLE} title={`${diagnostics.length} problem(s) found — ${errors} error(s)`}>
			<p style={SMALL}>&quot;Check Confluence links and titles&quot; finds most of these before a publish.</p>
			<table style={{ ...SMALL, marginBottom: "8px" }}>
				<tbody>
					{DIAGNOSTIC_KINDS.filter((kind) => summary[kind] > 0).map((kind) => (
						<tr key={kind}>
							<td>{DIAGNOSTICS[kind].label}</td>
							<td style={{ textAlign: "right" }}>{summary[kind]}</td>
						</tr>
					))}
				</tbody>
			</table>
			<ul style={LIST}>
				{pages.slice(0, PAGES_SHOWN).map((page) => (
					<PageDiagnostics key={page.sourcePath} page={page} />
				))}
			</ul>
			{pages.length > PAGES_SHOWN && (
				<Expandable label={`${pages.length - PAGES_SHOWN} more page(s)`}>
					<ul style={LIST}>
						{pages.slice(PAGES_SHOWN).map((page) => (
							<PageDiagnostics key={page.sourcePath} page={page} />
						))}
					</ul>
				</Expandable>
			)}
		</Box>
	);
};

const Renames: React.FC<{ renames: readonly TitleRename[] }> = ({ renames }) => (
	<Box colour={BLUE} title={`${renames.length} page(s) renamed, because titles must be unique`}>
		<p style={SMALL}>Several notes have the same title. Each got a short code that is made from its path.</p>
		<Expandable label="Renamed pages">
			<ul style={LIST}>
				{renames.map(({ filePath, originalTitle, renamedTitle }) => (
					<li key={filePath} style={{ marginBottom: "6px" }}>
						<div style={CODE}>{filePath}</div>
						{originalTitle} → <strong>{renamedTitle}</strong>
					</li>
				))}
			</ul>
		</Expandable>
	</Box>
);

/** The library cannot say which text changed, because Data Center has no ADF to compare with. */
export const PublishedPages: React.FC<{ notes: PublishedNote[] }> = ({ notes }) => (
	<ul>
		{notes.map(({ path, url, labelsChanged }) => (
			<li key={path}>
				<a href={url}>{path}</a>
				{labelsChanged && " (labels changed)"}
			</li>
		))}
	</ul>
);

// -- The modal --------------------------------------------------------------------

/** @param outcome what the publish did, or the error that ended it. */
export const CompletedView: React.FC<{ outcome: UploadResults | Error }> = ({ outcome }) => (
	<>
		<h1>Confluence Publish</h1>
		{outcome instanceof Error ? <PublishFailed error={outcome} /> : <Results results={outcome} />}
	</>
);

const PublishFailed: React.FC<{ error: Error }> = ({ error }) => (
	<Box colour={RED} title="Publish failed">
		<p style={{ ...CODE, whiteSpace: "pre-wrap" }}>{error.message}</p>
		<p style={SMALL}>The developer console has more details.</p>
	</Box>
);

const Results: React.FC<{ results: UploadResults }> = ({ results }) => {
	const { diagnostics, failedFiles, orphansHandled, renamedFiles, skipped, warning } = results;
	const published = results.published.length;
	return (
		<>
			{warning && <p style={{ color: `rgb(${ORANGE})` }}>{warning}</p>}
			{failedFiles.length > 0 && <Failures files={failedFiles} published={published} />}
			{published > 0 && (
				<h3 style={failedFiles.length > 0 ? {} : { color: `rgb(${GREEN})` }}>{published} note(s) published</h3>
			)}
			{skipped > 0 && <h3>{skipped} note(s) unchanged — skipped</h3>}
			{orphansHandled && <OrphanedPages summary={orphansHandled} />}
			{diagnostics.length > 0 && <Diagnostics diagnostics={diagnostics} />}
			{renamedFiles.length > 0 && <Renames renames={renamedFiles} />}
			{published + failedFiles.length + skipped === 0 && !warning && (
				<Box colour={ORANGE} title="No notes to publish">
					<p>
						Check the &quot;Folder to publish&quot; setting and the exclusion patterns. A note outside the folder needs{" "}
						<code>connie-publish: true</code> in its properties.
					</p>
				</Box>
			)}
			{published > 0 && (
				<Expandable label="Published pages">
					<PublishedPages notes={results.published} />
				</Expandable>
			)}
		</>
	);
};

export class CompletedModal extends Modal {
	private root: Root | undefined;

	constructor(
		app: App,
		private readonly outcome: UploadResults | Error,
	) {
		super(app);
	}

	override onOpen() {
		this.root = createRoot(this.contentEl);
		this.root.render(<CompletedView outcome={this.outcome} />);
	}

	override onClose() {
		this.root?.unmount();
		this.contentEl.empty();
	}
}

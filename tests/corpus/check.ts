/**
 * Publishes a folder of real notes to the simulated Data Center, twice, and compares the
 * pages with those of an earlier run. The tests show that a rule works. This shows what
 * a change does to thousands of pages that nobody wrote for a test.
 *
 * Fails when a note cannot be published, or when the second publish sends anything.
 * Diagrams are left as code, because there is no browser here to draw them.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { UploadResults } from "../../src/publishResults";
import { startPlugin, type Harness } from "../support/pluginHarness";
import { comparePages, type PublishedPage } from "./comparePages";

const USAGE = `npm run check:corpus -- <folder> [options]

  --settings <file.json>  settings that differ from the defaults, with paths that start at the folder's own name
  --save <file.json>      keep the pages, to compare with later
  --compare <file.json>   list the pages that differ from kept ones`;

/** The text of every file in a folder, by its path in the vault. Obsidian does not show hidden files. */
function readVault(folder: string, vaultPath: string): Record<string, string> {
	const files: Record<string, string> = {};
	for (const entry of readdirSync(folder, { withFileTypes: true })) {
		if (entry.name.startsWith(".")) continue;
		const [from, to] = [join(folder, entry.name), `${vaultPath}/${entry.name}`];
		if (entry.isDirectory()) Object.assign(files, readVault(from, to));
		else files[to] = readFileSync(from, "utf8").replace(entry.name.endsWith(".md") ? /```mermaid/g : /$^/, "```text");
	}
	return files;
}

function countKinds({ diagnostics = [] }: UploadResults): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const { kind } of diagnostics) counts[kind] = (counts[kind] ?? 0) + 1;
	return counts;
}

function pagesOf({ dc }: Harness, { filesUploadResult }: UploadResults): PublishedPage[] {
	const notes = new Map(filesUploadResult.map(({ adfFile }) => [String(adfFile.pageId), adfFile.absoluteFilePath]));
	return dc.live().map(({ id, title, labels, attachments, body }) => {
		const place = dc.breadcrumb(title).slice(0, -1).join(" > ");
		return {
			// A folder page without a landing note has nothing but its place.
			note: notes.get(id) ?? `(no note) ${place} > ${title}`,
			title,
			place,
			labels: [...labels].sort(),
			attachments: attachments.map((attachment) => attachment.title).sort(),
			body,
		};
	});
}

async function main(): Promise<number> {
	const { positionals, values } = parseArgs({
		allowPositionals: true,
		options: { settings: { type: "string" }, save: { type: "string" }, compare: { type: "string" } },
	});
	if (positionals.length !== 1) {
		console.error(USAGE);
		return 2;
	}
	const started = Date.now();
	const folder = resolve(positionals[0]);
	const folderToPublish = basename(folder);
	const files = readVault(folder, folderToPublish);
	const settings = values.settings ? JSON.parse(readFileSync(values.settings, "utf8")) : {};
	const harness = await startPlugin(files, { folderToPublish, batchSize: 50, ...settings });

	const first = await harness.publish();
	const pages = pagesOf(harness, first);
	const second = await harness.publish();
	const sentAgain = harness.dc.requests.filter(({ method }) => method !== "GET");

	const { failedFiles, filesUploadResult, renamedFiles } = first;
	console.log(
		`Notes published: ${filesUploadResult.length}, failed: ${failedFiles.length}, renamed: ${renamedFiles.length}`,
	);
	console.log(`Pages: ${pages.length}, with ${new Set(pages.flatMap(({ labels }) => labels)).size} different labels`);
	console.log(`Second publish: ${second.skipped} skipped, ${sentAgain.length} requests that change something`);
	console.log("Problems reported:", countKinds(first));
	for (const { fileName, reason } of failedFiles.slice(0, 10)) console.log(`  FAILED ${fileName}: ${reason}`);
	for (const { method, path } of sentAgain.slice(0, 10)) console.log(`  SENT AGAIN ${method} ${path}`);

	if (values.save) writeFileSync(values.save, JSON.stringify(pages));
	if (values.compare) console.log(comparePages(JSON.parse(readFileSync(values.compare, "utf8")), pages));
	console.log(`${Math.round((Date.now() - started) / 1000)} seconds`);
	return failedFiles.length > 0 || sentAgain.length > 0 || filesUploadResult.length === 0 ? 1 : 0;
}

main().then(
	(code) => process.exit(code),
	(error) => {
		console.error(error);
		process.exit(1);
	},
);

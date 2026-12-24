/**
 * Runs the real plugin entry point against an in-memory vault and a mock Data
 * Center, so a test can drive `doPublish` the way the commands do.
 */
import { getFrontMatterInfo, parseYaml, TFile, TFolder } from "obsidian";
import type { ConfluencePerPageForm } from "../../src/ConfluencePerPageForm";
import ConfluencePlugin from "../../src/main";
import type { UploadResults } from "../../src/publishResults";
import type { ObsidianPluginSettings } from "../../src/settings";
import { MockDataCenter, PARENT_ID } from "./mockDataCenter";
import { setTransport, shown, type Plugin as StubPlugin } from "./obsidianStub";

export { MockDataCenter, PARENT_ID, SERVICE_ACCOUNT, failure } from "./mockDataCenter";
export { shown } from "./obsidianStub";

type Frontmatter = Record<string, unknown>;
type Note = string | { frontmatter?: Frontmatter; body?: string };
/** The stub's TFile, plus the raw text the in-memory vault holds for it, and what Obsidian knows of that text. */
type VaultFile = TFile & { raw: string; cache?: object };

/** Throws when the frontmatter is not valid, as `processFrontMatter` does. */
function parseNote(raw: string): { frontmatter: Frontmatter | undefined; body: string } {
	const { exists, frontmatter, contentStart } = getFrontMatterInfo(raw);
	return { frontmatter: exists ? (parseYaml(frontmatter) ?? {}) : undefined, body: raw.slice(contentStart) };
}

/** What Obsidian's metadata cache holds for a note. */
function metadataOf(raw: string): object {
	const sections = getFrontMatterInfo(raw).exists ? [{ type: "yaml" }] : [];
	try {
		const { frontmatter, body } = parseNote(raw);
		const headings = [...body.matchAll(/^#+ (.+)$/gm)].map(([, heading]) => ({ heading }));
		return { frontmatter, sections, headings };
	} catch {
		return { sections };
	}
}

function serialiseNote(frontmatter: Frontmatter | undefined, body: string): string {
	const keys = Object.keys(frontmatter ?? {}).filter((key) => frontmatter?.[key] !== undefined);
	if (keys.length === 0) return body;
	return `---\n${keys.map((key) => `${key}: ${JSON.stringify(frontmatter?.[key])}`).join("\n")}\n---\n${body}`;
}

export class Harness {
	plugin!: ConfluencePlugin;
	/** Console output of the plugin calls so far. */
	readonly log: string[] = [];
	/** Notes Obsidian has not indexed yet, so their metadata is unknown. */
	readonly unindexed = new Set<string>();
	/** Files that the system does not let Obsidian read, or write. */
	readonly unreadable = new Set<string>();
	readonly readOnly = new Set<string>();
	private readonly files = new Map<string, VaultFile>();
	/** File name, with and without its extension → the files called that, oldest first. */
	private readonly named = new Map<string, Set<VaultFile>>();

	constructor(readonly dc: MockDataCenter) {}

	/** Create or replace a vault file. */
	write(path: string, note: Note): void {
		const { frontmatter, body } = typeof note === "string" ? { frontmatter: undefined, body: note } : note;
		this.put(path, serialiseNote(frontmatter, body ?? `Text of ${path}`));
	}

	private put(path: string, raw: string): void {
		const file = this.files.get(path) ?? this.newFile(path);
		file.raw = raw;
		file.cache = undefined;
	}

	private newFile(path: string): VaultFile {
		const file = new TFile() as VaultFile;
		file.path = path;
		file.name = path.split("/").pop() ?? "";
		const dot = file.name.lastIndexOf(".");
		file.extension = file.name.slice(dot + 1);
		file.basename = file.name.slice(0, dot);
		file.parent = { name: path.split("/").at(-2) ?? "" } as TFile["parent"];
		this.files.set(path, file);
		for (const name of [file.name, file.basename]) {
			this.named.set(name, (this.named.get(name) ?? new Set()).add(file));
		}
		return file;
	}

	private file(path: string): VaultFile {
		const file = this.files.get(path);
		if (!file) throw new Error(`No vault file ${path}`);
		return file;
	}

	/** Replace a note's body, and its frontmatter if any is given, as an author's edit does. */
	edit(path: string, body: string, frontmatter = this.frontmatter(path)): void {
		this.put(path, serialiseNote(frontmatter, body));
	}

	remove(path: string): void {
		const file = this.file(path);
		this.files.delete(path);
		for (const name of [file.name, file.basename]) this.named.get(name)?.delete(file);
	}

	/** Move a note. Its frontmatter, and so its connie-page-id, travels with it. */
	move(from: string, to: string): void {
		const { raw } = this.file(from);
		this.remove(from);
		this.put(to, raw);
	}

	frontmatter(path: string): Frontmatter | undefined {
		return parseNote(this.file(path).raw).frontmatter;
	}

	setFrontmatter(path: string, change: (frontmatter: Frontmatter) => void): void {
		const { frontmatter = {}, body } = parseNote(this.file(path).raw);
		change(frontmatter);
		this.put(path, serialiseNote(frontmatter, body));
	}

	/**
	 * Run an editor command on a note. Returns false when the command is not
	 * offered for it.
	 */
	async command(id: string, path: string): Promise<boolean> {
		const command = (this.plugin as unknown as StubPlugin).commands.get(id);
		const view = { file: this.file(path) };
		if (!command?.editorCheckCallback?.(true, null, view)) return false;
		command.editorCheckCallback(false, null, view);
		await new Promise((resolve) => setImmediate(resolve));
		return true;
	}

	/** Run a command that needs no open note, and wait for it. */
	async run(id: string): Promise<void> {
		await this.quietly(async () => (this.plugin as unknown as StubPlugin).commands.get(id)?.callback?.());
	}

	/** Open the page settings form of a note. `save` is what its Submit button calls. */
	pageSettingsForm(path: string): { save: ConfluencePerPageForm["save"] } {
		const command = (this.plugin as unknown as StubPlugin).commands.get("page-settings");
		command?.editorCallback?.(null, { file: this.file(path) });
		return shown.modals.at(-1) as { save: ConfluencePerPageForm["save"] };
	}

	/** The Confluence page id the publisher wrote into a note. */
	pageId(path: string): string {
		return String(this.frontmatter(path)?.["connie-page-id"]);
	}

	/** Change settings the way the settings tab does. */
	async configure(settings: Partial<ObsidianPluginSettings>): Promise<void> {
		await this.quietly(async () => {
			Object.assign(this.plugin.settings, settings);
			await this.plugin.saveSettings();
		});
	}

	async publish(path?: string, force = false): Promise<UploadResults> {
		this.dc.requests = [];
		return this.quietly(() => this.plugin.doPublish(path, force));
	}

	async dryRun() {
		return this.quietly(() => this.plugin.runDryRun());
	}

	/** Start the plugin from the given data.json, as an Obsidian restart does. */
	async boot(data: object): Promise<void> {
		const plugin = new (ConfluencePlugin as unknown as new (app: unknown) => ConfluencePlugin)(this.app());
		(plugin as unknown as { disk: unknown }).disk = data;
		await this.quietly(async () => plugin.onload());
		this.plugin = plugin;
	}

	/** Run something with the plugin's console output kept in `log`. */
	async quietly<T>(run: () => Promise<T>): Promise<T> {
		const { log, warn, error } = console;
		const record = (...args: unknown[]) => void this.log.push(args.map(String).join(" "));
		Object.assign(console, { log: record, warn: record, error: record });
		try {
			return await run();
		} finally {
			Object.assign(console, { log, warn, error });
		}
	}

	private app() {
		const lookup = (path: string): TFile | TFolder | null => {
			const file = this.files.get(path);
			if (file) return file;
			if (![...this.files.keys()].some((key) => key.startsWith(`${path}/`))) return null;
			const folder = new TFolder();
			folder.path = path;
			return folder;
		};
		return {
			vault: {
				getMarkdownFiles: () => [...this.files.values()].filter((f) => f.extension === "md"),
				getAbstractFileByPath: lookup,
				cachedRead: async (f: VaultFile) => {
					if (this.unreadable.has(f.path)) throw new Error(`EACCES: permission denied, open '${f.path}'`);
					return f.raw;
				},
				readBinary: async (f: VaultFile) => new TextEncoder().encode(f.raw).buffer,
				modify: async (f: VaultFile, raw: string) => this.put(f.path, raw),
				create: async (path: string, raw: string) => this.put(path, raw),
				createFolder: async () => {},
				adapter: { exists: async () => false },
			},
			metadataCache: {
				getCache: (path: string) => {
					const file = this.files.get(path);
					if (!file || this.unindexed.has(path)) return null;
					return (file.cache ??= metadataOf(file.raw));
				},
				getFirstLinkpathDest: (link: string) =>
					this.files.get(link) ??
					this.files.get(`${link}.md`) ??
					[...(this.named.get(link.split("/").at(-1) ?? "") ?? [])].find(
						(f) => f.basename === link || f.path.endsWith(`/${link}.md`) || f.path.endsWith(`/${link}`),
					) ??
					null,
			},
			workspace: {
				getActiveViewOfType: () => null,
				getLeaf: () => ({ openFile: async () => {} }),
				onLayoutReady: (callback: () => void) => callback(),
			},
			fileManager: {
				processFrontMatter: async (f: VaultFile, change: (frontmatter: Frontmatter) => void) => {
					if (this.readOnly.has(f.path)) throw new Error(`EACCES: permission denied, open '${f.path}'`);
					this.setFrontmatter(f.path, change);
				},
			},
		};
	}
}

/** Start the plugin on a vault whose publish folder is `Docs`. */
export async function startPlugin(
	notes: Record<string, Note>,
	settings: Partial<ObsidianPluginSettings> = {},
	dc = new MockDataCenter(),
): Promise<Harness> {
	shown.notices.length = shown.status.length = shown.modals.length = 0;
	setTransport(dc.transport);
	const harness = new Harness(dc);
	for (const [path, note] of Object.entries(notes)) harness.write(path, note);
	await harness.boot({
		confluenceBaseUrl: "https://confluence.example.test",
		confluenceParentId: PARENT_ID,
		atlassianUserName: "user",
		atlassianPassword: "password",
		folderToPublish: "Docs",
		retryMax: 0,
		...settings,
	});
	return harness;
}

/** The vault paths a publish reported as written, in order. */
export function publishedPaths(results: UploadResults): string[] {
	return results.filesUploadResult.map((r) => r.adfFile.absoluteFilePath);
}

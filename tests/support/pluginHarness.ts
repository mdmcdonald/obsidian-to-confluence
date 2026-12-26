/**
 * Runs the real plugin entry point against an in-memory vault and a mock Data
 * Center, so a test can drive `doPublish` the way the commands do.
 */
import { parseYaml, TFile, TFolder } from "obsidian";
import ConfluencePlugin from "../../src/main";
import type { UploadResults } from "../../src/publishResults";
import type { PublishHistory } from "../../src/publishState";
import type { ObsidianPluginSettings } from "../../src/settings";
import { MockDataCenter, PARENT_ID } from "./mockDataCenter";
import { setTransport, shown, type Plugin as StubPlugin } from "./obsidianStub";
import { quietly } from "./quietly";

export { MockDataCenter, PARENT_ID, failure } from "./mockDataCenter";
export { shown } from "./obsidianStub";

type Frontmatter = Record<string, unknown>;
type Note = string | { frontmatter?: Frontmatter; body?: string };
/** The stub's TFile, plus the raw text the in-memory vault holds for it, and what Obsidian knows of that text. */
type VaultFile = TFile & { raw: string; cache?: object };

type VaultListener = (file: TFile, oldPath?: string) => void;

/** Throws when the YAML is not valid. A block that holds only a text or a number counts as none. */
function propertiesIn(yaml: string): Frontmatter | undefined {
	const properties: unknown = parseYaml(yaml);
	return typeof properties === "object" && properties !== null ? (properties as Frontmatter) : undefined;
}

/** A note as `processFrontMatter` reads it, which throws when the frontmatter is not valid. */
function parseNote(raw: string): { frontmatter: Frontmatter | undefined; body: string } {
	const [block = "", yaml = ""] = /^---\r?\n([^]*?\n)??---(?:\r?\n|$)/.exec(raw) ?? [];
	return { frontmatter: propertiesIn(yaml), body: raw.slice(block.length) };
}

/** Obsidian leaves out a byte order mark when it reads a note, but not when it changes one. */
function withoutMark(raw: string): string {
	return raw.replace(/^\uFEFF/, "");
}

/**
 * What Obsidian's metadata cache holds for a note. For its index, the properties end at the first
 * "---" that starts a line, whatever follows it there.
 */
function metadataOf(raw: string): object {
	const [block = "", yaml = ""] = /^---\r?\n([^]*?\n)??---/.exec(raw) ?? [];
	const sections = block ? [{ type: "yaml" }] : [];
	try {
		const headings = [...raw.slice(block.length).matchAll(/^#+ (.+)$/gm)].map(([, heading]) => ({ heading }));
		return { frontmatter: propertiesIn(yaml), sections, headings };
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
	/** Notes Obsidian has not indexed yet, so their metadata is unknown. */
	readonly unindexed = new Set<string>();
	/** Notes whose latest change Obsidian has not taken in yet, so that it still gives their old properties. */
	readonly outOfDate = new Set<string>();
	/** Files that the system does not let Obsidian read, or write. */
	readonly unreadable = new Set<string>();
	readonly readOnly = new Set<string>();
	/** Paths of the files that the plugin keeps for itself, such as drawn diagrams. */
	readonly pluginFiles = new Set<string>();
	/** Called with the path of each file that the plugin reads as text. */
	onRead: ((path: string) => void) | undefined;
	private readonly files = new Map<string, VaultFile>();
	/** File name, with and without its extension → the files called that, oldest first. */
	private readonly named = new Map<string, Set<VaultFile>>();
	/** What the plugin does when a file changes, by the name of the event. */
	private readonly listeners = new Map<string, VaultListener[]>();

	constructor(readonly dc: MockDataCenter) {}

	/** Create or replace a vault file. */
	write(path: string, note: Note): void {
		const { frontmatter, body } = typeof note === "string" ? { frontmatter: undefined, body: note } : note;
		this.put(path, serialiseNote(frontmatter, body ?? `Text of ${path}`));
	}

	private put(path: string, raw: string): void {
		const known = this.files.get(path);
		const file = known ?? this.newFile(path);
		if (this.outOfDate.has(path)) file.cache ??= metadataOf(withoutMark(file.raw));
		else file.cache = undefined;
		file.raw = raw;
		this.emit(known ? "modify" : "create", file);
	}

	private emit(event: string, file: TFile, oldPath?: string): void {
		for (const listener of this.listeners.get(event) ?? []) listener(file, oldPath);
	}

	private newFile(path: string): VaultFile {
		const file = new TFile() as VaultFile;
		file.path = path;
		file.name = path.split("/").pop() ?? "";
		const dot = file.name.lastIndexOf(".");
		file.extension = file.name.slice(dot + 1);
		file.basename = file.name.slice(0, dot);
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
		this.emit("delete", this.take(path));
	}

	private take(path: string): VaultFile {
		const file = this.file(path);
		this.files.delete(path);
		for (const name of [file.name, file.basename]) this.named.get(name)?.delete(file);
		return file;
	}

	/** Move a note. Its frontmatter, and so its connie-page-id, travels with it. */
	move(from: string, to: string): void {
		const { raw } = this.take(from);
		const file = Object.assign(this.newFile(to), { raw });
		this.emit("rename", file, from);
	}

	/** All that is in a file. */
	text(path: string): string {
		return this.file(path).raw;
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
		await quietly(async () => (this.plugin as unknown as StubPlugin).commands.get(id)?.callback?.());
	}

	/** The Confluence page id the publisher wrote into a note. */
	pageId(path: string): string {
		return String(this.frontmatter(path)?.["connie-page-id"]);
	}

	/** Change settings the way the settings tab does. */
	async configure(settings: Partial<ObsidianPluginSettings>): Promise<void> {
		await quietly(async () => {
			Object.assign(this.plugin.settings, settings);
			await this.plugin.saveSettings();
		});
	}

	/** Do something once, when the text of the page with this title arrives in Confluence. */
	whenWriting(title: string, change: () => void): void {
		this.dc.intercept = ({ method, body }) => {
			if (method !== "PUT" || body?.title !== title) return undefined;
			this.dc.intercept = undefined;
			change();
			return undefined;
		};
	}

	async publish(path?: string, force = false): Promise<UploadResults> {
		this.dc.requests = [];
		return quietly(() => this.plugin.doPublish(path, force));
	}

	async dryRun() {
		return quietly(() => this.plugin.runDryRun());
	}

	/** What the plugin has stored: its settings and its publish history. */
	get stored() {
		return (this.plugin as unknown as StubPlugin).disk as ObsidianPluginSettings & PublishHistory;
	}

	/** Start the plugin from the given data.json, as an Obsidian restart does. */
	async boot(data: object): Promise<void> {
		const plugin = new (ConfluencePlugin as unknown as new (app: unknown) => ConfluencePlugin)(this.app());
		(plugin as unknown as { disk: unknown }).disk = data;
		await quietly(async () => plugin.onload());
		this.plugin = plugin;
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
					this.onRead?.(f.path);
					if (this.unreadable.has(f.path)) throw new Error(`EACCES: permission denied, open '${f.path}'`);
					return withoutMark(f.raw);
				},
				readBinary: async (f: VaultFile) => new TextEncoder().encode(f.raw).buffer,
				modify: async (f: VaultFile, raw: string) => this.put(f.path, raw),
				process: async (f: VaultFile, change: (raw: string) => string) => {
					const raw = change(f.raw);
					if (raw !== f.raw) this.put(f.path, raw);
				},
				create: async (path: string, raw: string) => this.put(path, raw),
				on: (event: string, listener: VaultListener) =>
					void this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]),
				adapter: {
					exists: async (path: string) => [...this.pluginFiles].some((file) => `${file}/`.startsWith(`${path}/`)),
					list: async (folder: string) => ({
						files: [...this.pluginFiles].filter((file) => file.startsWith(`${folder}/`)),
					}),
					remove: async (path: string) => void this.pluginFiles.delete(path),
				},
			},
			metadataCache: {
				getCache: (path: string) => {
					const file = this.files.get(path);
					if (!file || this.unindexed.has(path)) return null;
					return (file.cache ??= metadataOf(withoutMark(file.raw)));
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

/**
 * Start the plugin on a vault whose publish folder is `Docs`. The page tree starts at the
 * folder that all published notes share, so a test that needs a page for `Docs/Sub` also
 * needs a note next to that folder. Most tests call it `Docs/z.md`.
 */
export async function startPlugin(
	notes: Record<string, Note>,
	settings: Partial<ObsidianPluginSettings> = {},
	dc = new MockDataCenter(),
): Promise<Harness> {
	shown.notices.length = shown.modals.length = 0;
	setTransport(dc.transport);
	const harness = new Harness(dc);
	for (const [path, note] of Object.entries(notes)) harness.write(path, note);
	await harness.boot({
		confluenceBaseUrl: "https://confluence.example.test",
		confluenceParentId: PARENT_ID,
		accessToken: "pat",
		folderToPublish: "Docs",
		...settings,
	});
	return harness;
}

/** The vault paths a publish reported as written, in order. */
export function publishedPaths(results: UploadResults): string[] {
	return results.published.map(({ path }) => path);
}

/** Those it could not publish. */
export function failedPaths(results: UploadResults): string[] {
	return results.failedFiles.map(({ fileName }) => fileName);
}

/** `kind: note` of every problem that a publish or a check reported, in order. */
export function problemsOf({ diagnostics }: Pick<UploadResults, "diagnostics">): string[] {
	return diagnostics.map(({ kind, sourcePath }) => `${kind}: ${sourcePath}`);
}

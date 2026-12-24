/**
 * A stand-in for the `obsidian` module, which only exists inside the app.
 *
 * `esbuild.test.mjs` aliases `obsidian` to this file, so the plugin's real entry
 * point can run under `node --test`. Only what `src/` uses at run time is here.
 */

/** Everything the plugin showed the user, for assertions. */
export const shown = { notices: [] as string[], status: [] as string[], modals: [] as unknown[] };

export class TAbstractFile {
	path = "";
	name = "";
	parent: { name: string } | null = null;
}

export class TFile extends TAbstractFile {
	basename = "";
	extension = "";
}

export class TFolder extends TAbstractFile {}

export class Notice {
	constructor(message: string) {
		shown.notices.push(String(message));
	}
	setMessage(message: string): this {
		shown.notices.push(String(message));
		return this;
	}
	hide(): void {}
}

export class MarkdownView {}

export class Modal {
	contentEl = { empty() {} };
	constructor(public app: unknown) {}
	/** Recorded instead of rendered: there is no DOM here. */
	open(): void {
		shown.modals.push(this);
	}
	close(): void {}
}

export class PluginSettingTab {
	constructor(
		public app: unknown,
		public plugin: unknown,
	) {}
}

export class Setting {}

export interface StubCommand {
	id: string;
	checkCallback?: (checking: boolean) => boolean | void;
	editorCheckCallback?: (checking: boolean, editor: unknown, view: unknown) => boolean | void;
	editorCallback?: (editor: unknown, view: unknown) => unknown;
}

export class Plugin {
	manifest = { dir: "plugin" };
	commands = new Map<string, StubCommand>();
	ribbonAction: (() => unknown) | undefined;
	/** What `saveData` last wrote, i.e. the plugin's data.json. */
	disk: unknown = null;

	constructor(public app: unknown) {}

	async loadData(): Promise<unknown> {
		return structuredClone(this.disk);
	}
	async saveData(data: unknown): Promise<void> {
		this.disk = JSON.parse(JSON.stringify(data));
	}
	addStatusBarItem() {
		return {
			style: {},
			addClass() {},
			setAttribute() {},
			addEventListener() {},
			setText: (text: string) => void shown.status.push(text),
		};
	}
	registerInterval(id: number): void {
		clearInterval(id);
	}
	addSettingTab(): void {}
	addRibbonIcon(_icon: string, _title: string, action: () => unknown): void {
		this.ribbonAction = action;
	}
	addCommand(command: StubCommand): void {
		this.commands.set(command.id, command);
	}
}

const FRONTMATTER = /^---\n([\s\S]*?\n)?---(?:\n|$)/;

export function getFrontMatterInfo(content: string) {
	const match = FRONTMATTER.exec(content);
	return {
		exists: match !== null,
		frontmatter: match?.[1] ?? "",
		contentStart: match?.[0].length ?? 0,
	};
}

/**
 * Frontmatter in the tests is one `key: <JSON>` per line, which is also valid
 * YAML. Like the real parser, this returns null for an empty block and throws on
 * anything else it cannot read.
 */
export function parseYaml(yaml: string): Record<string, unknown> | null {
	const lines = yaml.split("\n").filter((line) => line.trim() && !line.startsWith("#"));
	if (lines.length === 0) return null;
	return Object.fromEntries(
		lines.map((line) => {
			const colon = line.indexOf(": ");
			return [line.slice(0, colon), JSON.parse(line.slice(colon + 2))];
		}),
	);
}

let mermaid: unknown;

/** Stand in for the Mermaid that comes with Obsidian. */
export function setMermaid(next: unknown): void {
	mermaid = next;
}

export async function loadMermaid(): Promise<unknown> {
	if (!mermaid) throw new Error("No mock Mermaid installed");
	return mermaid;
}

type HttpRequest = { url: string; method: string; headers?: Record<string, string>; body?: unknown };
type Transport = (request: HttpRequest) => Promise<unknown>;
let transport: Transport | undefined;

/** Route the plugin's HTTP calls to a mock server. */
export function setTransport(next: Transport): void {
	transport = next;
}

export async function requestUrl(request: HttpRequest): Promise<unknown> {
	if (!transport) throw new Error("No mock transport installed");
	return transport(request);
}

// The plugin runs in Electron, where `window` is the global object.
(globalThis as { window?: unknown }).window ??= globalThis;

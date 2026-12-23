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

export function normalizePath(path: string): string {
	return path.split("/").filter(Boolean).join("/");
}

export async function loadMermaid(): Promise<unknown> {
	return {};
}

type Transport = (request: { url: string; method: string; body?: unknown }) => Promise<unknown>;
let transport: Transport | undefined;

/** Route the plugin's HTTP calls to a mock server. */
export function setTransport(next: Transport): void {
	transport = next;
}

export async function requestUrl(request: { url: string; method: string; body?: unknown }): Promise<unknown> {
	if (!transport) throw new Error("No mock transport installed");
	return transport(request);
}

// The plugin runs in Electron, where `window` is the global object.
(globalThis as { window?: unknown }).window ??= globalThis;

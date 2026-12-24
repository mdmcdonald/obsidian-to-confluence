/**
 * A stand-in for the `obsidian` module, which only exists inside the app.
 *
 * `esbuild.test.mjs` aliases `obsidian` to this file, so the plugin's real entry
 * point can run under `node --test`. Only what `src/` uses at run time is here.
 */

import { parse } from "yaml";

/** Everything the plugin showed the user, for assertions. */
export const shown = {
	notices: [] as string[],
	modals: [] as unknown[],
	/** What the settings tab shows. */
	settings: [] as Setting[],
};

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
	containerEl = { empty: () => void (shown.settings.length = 0) };
	constructor(
		public app: unknown,
		public plugin: unknown,
	) {}
}

/** One control of a setting. `change` is what the user does to it. */
class Control {
	value: unknown;
	change: (value: unknown) => unknown = () => {};
	inputEl = { style: {} };
	options: Record<string, string> | undefined;
	setPlaceholder = () => this;
	setButtonText = () => this;
	onClick = () => this;
	addOptions(options: Record<string, string>): this {
		this.options = options;
		return this;
	}
	setValue(value: unknown): this {
		this.value = value;
		return this;
	}
	onChange(change: (value: unknown) => unknown): this {
		this.change = change;
		return this;
	}
}

export class Setting {
	name = "";
	control = new Control();
	/** The text on the line below the description. */
	problem = "";
	isHeading = false;
	isShown = true;
	settingEl = { style: {}, toggle: (show: boolean) => void (this.isShown = show) };
	descEl = { createDiv: () => ({ style: {}, setText: (text: string) => void (this.problem = text) }) };
	constructor() {
		shown.settings.push(this);
	}
	setName(name: string): this {
		this.name = name;
		return this;
	}
	setDesc = () => this;
	setHeading(): this {
		this.isHeading = true;
		return this;
	}
	private add = (configure: (control: Control) => unknown): this => {
		configure(this.control);
		return this;
	};
	addText = this.add;
	addTextArea = this.add;
	addToggle = this.add;
	addDropdown = this.add;
	addButton = this.add;
}

export interface StubCommand {
	id: string;
	callback?: () => unknown;
	editorCheckCallback?: (checking: boolean, editor: unknown, view: unknown) => boolean | void;
}

export class Plugin {
	manifest = { dir: "plugin" };
	commands = new Map<string, StubCommand>();
	ribbonAction: (() => unknown) | undefined;
	settingTab: { display(): void } | undefined;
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
			setText() {},
		};
	}
	registerInterval(id: number): void {
		clearInterval(id);
	}
	registerEvent(): void {}
	addSettingTab(tab: { display(): void }): void {
		this.settingTab = tab;
	}
	addRibbonIcon(_icon: string, _title: string, action: () => unknown): void {
		this.ribbonAction = action;
	}
	addCommand(command: StubCommand): void {
		this.commands.set(command.id, command);
	}
}

const FRONTMATTER = /^---\r?\n([\s\S]*?\n)?---(?:\r?\n|$)/;

export function getFrontMatterInfo(content: string) {
	const match = FRONTMATTER.exec(content);
	return {
		exists: match !== null,
		frontmatter: match?.[1] ?? "",
		contentStart: match?.[0].length ?? 0,
	};
}

/**
 * Obsidian's own parser only exists in the app. Like that one, this keeps dates as text, and
 * throws on invalid YAML with a message that goes on with the line and a pointer to the mistake.
 */
export function parseYaml(text: string): unknown {
	try {
		return parse(text);
	} catch (error) {
		throw new Error(`${(error as Error).message} at line 1, column 8:\n\n${text.split("\n")[0]}\n       ^\n`);
	}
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

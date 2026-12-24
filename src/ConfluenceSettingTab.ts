import { Notice, PluginSettingTab, Setting, type App } from "obsidian";
import { testConnection } from "./DataCenterClient";
import type ConfluencePlugin from "./main";
import { DEFAULT_SETTINGS, parseTextMap, type ObsidianPluginSettings } from "./settings";
import { LABEL_FIELDS } from "./taxonomyLabels";
import { errorText } from "./text";

/** The settings that hold a T. */
type KeysOf<T> = {
	[K in keyof ObsidianPluginSettings]-?: ObsidianPluginSettings[K] extends T ? K : never;
}[keyof ObsidianPluginSettings];

/** The settings that hold one of a few fixed words. */
type ChoiceKey = {
	[K in KeysOf<string>]: string extends ObsidianPluginSettings[K] ? never : K;
}[KeysOf<string>];

export class ConfluenceSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: ConfluencePlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		this.containerEl.empty();
		this.showConnection();
		this.showPublishSet();
		this.showTitlesAndFolders();
		this.showPageContent();
		this.showLabels();
		this.showSpeedAndErrors();
	}

	// -- Sections -------------------------------------------------------------

	private showConnection(): void {
		const { settings } = this.plugin;
		this.addHeading("Confluence Data Center 9.2 connection");
		this.addText(
			"confluenceBaseUrl",
			"Confluence base URL",
			'Full address of Confluence, with its context path if it has one, for example "https://intranet.example.com/confluence". Do not add "/rest/api".',
			"https://confluence.example.com",
		);
		this.addText(
			"accessToken",
			"Personal Access Token",
			"Pages are published with the account that the token belongs to. Make one in your Confluence profile, under Personal Access Tokens.",
			"",
		).type = "password";
		this.addSetting(
			"Test connection",
			"Check the base URL and the token, and show which account it belongs to. This does not check the parent page.",
		).addButton((button) =>
			button.setButtonText("Test").onClick(async () => {
				button.setDisabled(true).setButtonText("Testing…");
				try {
					new Notice(`✓ Connected as ${await testConnection(settings)}`, 5000);
				} catch (error) {
					new Notice(`✗ Connection failed: ${errorText(error)}`, 8000);
				} finally {
					button.setDisabled(false).setButtonText("Test");
				}
			}),
		);
		this.addText(
			"confluenceParentId",
			"Confluence parent page ID",
			"The number of the page that all notes are published below.",
			"123456789",
		);
	}

	private showPublishSet(): void {
		this.addHeading("What is published");
		this.addText(
			"folderToPublish",
			"Folder to publish",
			"A folder in the vault. Leave it empty to publish the whole vault.",
			"Work/Documentation",
		);
		this.addLines(
			"excludeGlobs",
			"Exclusion patterns",
			"One pattern per line, matched against each note's path in the publish folder. Supports *, **, ? and [abc]. A leading ! includes a note again. A pattern without a slash, or with only a trailing one, matches at any depth. Start it with / to match only at the top of the publish folder. A note with connie-publish: true is published even if a pattern matches it. Lines that start with # are comments.",
			"_drafts/\n/archive/**\n!/archive/keep/**",
		);
		this.addText(
			"excludeListFile",
			"Exclusion list file",
			"A file in the vault with more exclusion patterns. A .yaml or .yml file has them in a list called exclude. Any other file has one per line, with # for comments. If the file is missing or cannot be read, nothing is published.",
			"Governance/confluence-exclusions.yaml",
		);
		this.addChoice(
			"onDeletedNote",
			"When a note is deleted",
			'With "Publish All", what to do with a page whose note was deleted, excluded by a pattern, or set to connie-publish: false. A note that is only outside "Folder to publish" keeps its page. The plugin does not check who created a page, so before you choose trash, make sure no note has the connie-page-id of a page you want to keep. The page of a renamed or empty folder that has no landing note is not tracked: remove it in Confluence.',
			{ off: "Do nothing (default)", report: "List the page in the results", trash: "Move the page to the trash" },
		);
		this.addNumber(
			"maxDeletePerPublish",
			"Max pages to remove per publish",
			'If one publish would trash more pages than this, it trashes none and lists them instead. This protects you from a mistake in "Folder to publish". 0 means no limit.',
		);
	}

	private showTitlesAndFolders(): void {
		this.addHeading("Titles and folders");
		this.addChoice(
			"titleSource",
			"Page title source",
			"Where a page's title comes from. A connie-title in the note's properties always wins.",
			{
				filename: "File name (default)",
				"first-heading": "First heading, or else the file name",
				frontmatter: "Title property, or else the first heading or the file name",
			},
		);
		this.addChoice(
			"consumeFirstHeading",
			"Remove the first heading",
			"Confluence shows the title above the text, so a note that starts with its own title shows it twice. The comparison ignores case, emoji, an identifier in front, and a remark in brackets at the end.",
			{ never: "Never (default)", "when-matching": "When it is the same as the title", always: "Always" },
		);
		this.addToggle(
			"publishRootLanding",
			"Publish the root landing note into the parent page",
			"Write the landing note of the folder where the page tree starts into the parent page, instead of a page below it. That is usually the README or index note of the publish folder. This replaces the text of the parent page, and happens only if that page is empty or this account was the last to edit it.",
		);
	}

	private showPageContent(): void {
		this.addHeading("Page content");
		this.addToggle(
			"showMetadataPanel",
			"Metadata panel",
			"Start each page with a Page Properties table of the note's id, type, status, subject and relationships, such as parent and requires. Relationships link to their pages. Page Properties Reports in Confluence can use the table.",
		);
		this.addChoice(
			"latexRendering",
			"LaTeX rendering",
			"How maths is published. The macros need the Appfire LaTeX Math app, so look for it in Confluence's macro browser first. As code, the TeX source is readable without the app.",
			{ appfire: "Appfire LaTeX macros (default)", fallback: "As code" },
		);
		this.addToggle(
			"attachLinkedFiles",
			"Attach linked files",
			"Attach a PDF, script or other file to the page of a note that links to it. When this is off, only the text of such a link is shown, because the link would lead nowhere in Confluence. Images are always uploaded.",
		);
	}

	private showLabels(): void {
		this.addHeading("Labels");
		this.addToggle(
			"mapTaxonomyToLabels",
			"Taxonomy terms as labels",
			'Turn each note\'s subject, type and other classification into Confluence labels, so that people can click them and find pages by them. "Machine Learning" becomes machine-learning. Labels that people add in Confluence are kept.',
		);
		this.addSetting(
			"Properties used as labels",
			'Tags always follow this choice. The other properties become labels only when "Taxonomy terms as labels" is on.',
		);
		for (const field of LABEL_FIELDS) {
			const { labelSources } = this.plugin.settings;
			const setting = this.addSetting(field, "").addToggle((toggle) =>
				toggle.setValue(labelSources[field]).onChange(async (value) => {
					labelSources[field] = value;
					await this.plugin.saveSettings();
				}),
			);
			setting.settingEl.style.paddingLeft = "2em";
		}
		this.addText(
			"labelAllowlistFile",
			"Label vocabulary file",
			'A YAML file in the vault that lists the allowed terms, in one list or several. Other terms do not become labels, and "Check Confluence links and titles" lists them. Leave empty to allow every term.',
			"Governance/tag-vocabulary.yaml",
		);
		this.addJsonMap(
			"labelPrefixes",
			"Label prefixes",
			"JSON that gives the labels of a property a prefix. With the prefix type-, the note type hub becomes type-hub, and stays apart from the tag hub. Tags never get a prefix.",
			'{\n  "type": "type-"\n}',
		);
	}

	private showSpeedAndErrors(): void {
		this.addHeading("Speed and errors");
		this.addNumber("batchSize", "Batch size", "How many notes to publish at the same time.", 1, 100);
		this.addToggle(
			"debugLogging",
			"Debug logging",
			"Write the start of every request and answer to the developer console. Leave this off for a large publish.",
		);
	}

	// -- Controls ---------------------------------------------------------------

	private addHeading(text: string): void {
		new Setting(this.containerEl).setName(text).setHeading();
	}

	private addSetting(name: string, description: string): Setting {
		return new Setting(this.containerEl).setName(name).setDesc(description);
	}

	private async save<K extends keyof ObsidianPluginSettings>(key: K, value: ObsidianPluginSettings[K]): Promise<void> {
		this.plugin.settings[key] = value;
		await this.plugin.saveSettings();
	}

	private addToggle(key: KeysOf<boolean>, name: string, description: string): void {
		this.addSetting(name, description).addToggle((toggle) =>
			toggle.setValue(this.plugin.settings[key]).onChange((value) => this.save(key, value)),
		);
	}

	private addChoice<K extends ChoiceKey>(
		key: K,
		name: string,
		description: string,
		options: Record<ObsidianPluginSettings[K], string>,
		afterChange?: () => void,
	): void {
		this.addSetting(name, description).addDropdown((dropdown) =>
			dropdown
				.addOptions(options)
				.setValue(this.plugin.settings[key])
				.onChange(async (value) => {
					await this.save(key, value as ObsidianPluginSettings[K]);
					afterChange?.();
				}),
		);
	}

	private addText(
		key: Exclude<KeysOf<string>, ChoiceKey>,
		name: string,
		description: string,
		placeholder: string,
	): HTMLInputElement {
		let inputEl!: HTMLInputElement;
		this.addSetting(name, description).addText((text) => {
			inputEl = text.inputEl;
			text
				.setPlaceholder(placeholder)
				.setValue(this.plugin.settings[key])
				.onChange((value) => this.save(key, value));
		});
		return inputEl;
	}

	/** A whole number. One that is not valid is not saved, and the reason is shown. */
	private addNumber(key: KeysOf<number>, name: string, description: string, min = 0, max = Infinity): void {
		const setting = this.addSetting(name, `${description} Default ${DEFAULT_SETTINGS[key]}.`);
		const showError = errorLine(setting);
		setting.addText((text) =>
			text.setValue(String(this.plugin.settings[key])).onChange(async (value) => {
				const number = /^\s*\d+\s*$/.test(value) ? Number(value) : NaN;
				if (number >= min && number <= max) {
					showError("");
					await this.save(key, number);
					return;
				}
				const range = max === Infinity ? `of ${min} or more` : `from ${min} to ${max}`;
				showError(`This must be a whole number ${range}. The plugin still uses ${this.plugin.settings[key]}.`);
			}),
		);
	}

	private addLines(
		key: KeysOf<string[]>,
		name: string,
		description: string,
		placeholder: string,
		tidy = (lines: string[]) => lines,
	): void {
		this.addSetting(name, description).addTextArea((area) => {
			area.inputEl.rows = 5;
			area.inputEl.style.width = "100%";
			area
				.setPlaceholder(placeholder)
				.setValue(this.plugin.settings[key].join("\n"))
				.onChange((value) => this.save(key, tidy(value.split("\n"))));
		});
	}

	/** JSON that maps texts to texts. While it is not valid it is not saved, and the reason is shown. */
	private addJsonMap(key: "labelPrefixes", name: string, description: string, placeholder: string): void {
		const setting = this.addSetting(name, description);
		const showError = errorLine(setting);
		setting.addTextArea((area) => {
			area.inputEl.rows = 6;
			area.inputEl.style.width = "100%";
			area
				.setPlaceholder(placeholder)
				.setValue(JSON.stringify(this.plugin.settings[key], null, 2))
				.onChange(async (value) => {
					try {
						const map = parseTextMap(value);
						showError("");
						await this.save(key, map);
					} catch (error) {
						showError(`This was not saved. ${errorText(error)}`);
					}
				});
		});
	}
}

/** A line below a setting's description, for what is wrong with its value. */
function errorLine(setting: Setting): (message: string) => void {
	const line = setting.descEl.createDiv();
	line.style.color = "var(--text-error)";
	return (message) => line.setText(message);
}

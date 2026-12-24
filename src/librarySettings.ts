/** What `@markdown-confluence/lib` wants to know, made from the plugin's own settings. */
import { SettingsLoader, type ConfluenceUploadSettings } from "@markdown-confluence/lib";
import type { ObsidianPluginSettings } from "./settings";

type LibrarySettings = ConfluenceUploadSettings.ConfluenceSettings;

export function librarySettings({
	confluenceBaseUrl,
	confluenceParentId,
	folderToPublish,
}: ObsidianPluginSettings): LibrarySettings {
	return {
		confluenceBaseUrl,
		confluenceParentId,
		folderToPublish,
		contentRoot: "",
		// PublishIndex decides every title.
		firstHeadingPageTitle: false,
		// For Confluence Cloud. DataCenterClient signs in with the token.
		atlassianUserName: "",
		atlassianApiToken: "",
	};
}

/** Hands them to the library's publisher. The library's own loaders insist on Cloud credentials. */
export class LibrarySettingsLoader extends SettingsLoader {
	constructor(private readonly settings: ObsidianPluginSettings) {
		super();
	}

	override loadPartial(): LibrarySettings {
		return librarySettings(this.settings);
	}

	override load(): LibrarySettings {
		return this.loadPartial();
	}
}

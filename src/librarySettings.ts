/** What `@markdown-confluence/lib` wants to know, made from the plugin's own settings. */
import type { ConfluenceUploadSettings } from "@markdown-confluence/lib";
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

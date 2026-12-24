/** How to reach Confluence, and what is wrong with the settings when that cannot work. */
import type { ObsidianPluginSettings } from "./settings";

export type ConnectionSettings = Pick<
	ObsidianPluginSettings,
	"confluenceBaseUrl" | "usePersonalAccessToken" | "accessToken" | "atlassianUserName" | "atlassianPassword"
>;

/** What is missing or malformed in the address or the credentials, or undefined. */
export function connectionProblem(settings: ConnectionSettings): string | undefined {
	if (!settings.confluenceBaseUrl) return "Enter the Confluence base URL in the settings.";
	let protocol: string;
	try {
		({ protocol } = new URL(settings.confluenceBaseUrl));
	} catch {
		return "The Confluence base URL is not a complete address, such as https://confluence.example.com.";
	}
	if (protocol !== "https:" && protocol !== "http:")
		return "The Confluence base URL must start with https:// or http://.";
	if (settings.usePersonalAccessToken) {
		return settings.accessToken.trim() ? undefined : "Enter a Personal Access Token in the settings.";
	}
	if (!settings.atlassianUserName.trim()) return "Enter your Confluence username in the settings.";
	return settings.atlassianPassword ? undefined : "Enter your Confluence password in the settings.";
}

/** The same, for a publish, which also needs a page to publish under. */
export function publishProblem(settings: ConnectionSettings & { confluenceParentId: string }): string | undefined {
	const problem = connectionProblem(settings);
	if (problem) return problem;
	if (/^[1-9][0-9]*$/.test(settings.confluenceParentId)) return undefined;
	return 'The "Confluence parent page ID" must be a number. Find it in the address of the page\'s "Page information" view.';
}

/** The Authorization header for the chosen authentication method. */
export function authorizationHeader(settings: ConnectionSettings): string {
	if (settings.usePersonalAccessToken) return `Bearer ${settings.accessToken.trim()}`;
	const credentials = `${settings.atlassianUserName.trim()}:${settings.atlassianPassword}`;
	return `Basic ${Buffer.from(credentials).toString("base64")}`;
}

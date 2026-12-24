/**
 * The REST client for Confluence Data Center 9.2.
 *
 * It takes the place of confluence.js's own client, because Obsidian can only
 * reach another host through `requestUrl`. What Data Center needs differently from
 * Cloud is in dataCenterRequest.ts, dataCenterResponse.ts and `Attachments` below.
 */
import { Api, type Client, type Parameters, type RequestConfig } from "confluence.js";
import type { RequiredConfluenceClient } from "@markdown-confluence/lib";
import { requestUrl, type RequestUrlResponse } from "obsidian";
import { convertAdfToStorageFormat } from "./AdfToStorageFormat";
import { connectionProblem, type ConnectionSettings } from "./connection";
import { attachmentsPage, toDataCenterRequest, type DataCenterRequest } from "./dataCenterRequest";
import { addCloudFields, attachmentNames } from "./dataCenterResponse";
import { HTTPError } from "./httpError";
import type { AdfNode } from "./parsedPage";
import { DEFAULT_RETRY_POLICY, sendWithRetry, type RetryPolicy } from "./retry";
import { runSettings, type ObsidianPluginSettings } from "./settings";
import { errorText } from "./text";

type ClientSettings = ConnectionSettings & Pick<ObsidianPluginSettings, "debugLogging" | "latexRendering">;

/** How much of a request or response the debug log shows. */
const DEBUG_LENGTH = 2000;

/** Uploads that replace a file of the same name, which Data Center does in two steps. */
class Attachments extends Api.ContentAttachments {
	/**
	 * Cloud does this with one PUT, to which Data Center answers 405. Its POST only adds.
	 *
	 * @param upload has one attachment, like every upload of the library and of this plugin.
	 */
	override async createOrUpdateAttachments(upload: Parameters.CreateOrUpdateAttachments): Promise<any> {
		const { id } = upload;
		const [attachment] = [upload.attachments].flat();
		try {
			return await this.createAttachments({ id, attachments: attachment });
		} catch (error) {
			// The name is taken, or the file was refused for another reason.
			if (!(error instanceof HTTPError) || error.response.status !== 400) throw error;
			const { filename } = attachment;
			const { results } = await this.getAttachments({ id, filename, limit: 200 });
			const existing = results?.find(({ title }) => title === filename);
			if (!existing) throw error;
			const replaced = await this.updateAttachmentData({ id, attachmentId: existing.id, attachment });
			return "results" in replaced ? replaced : { results: [replaced] }; // as an upload is answered
		}
	}
}

export class DataCenterClient implements Client, RequiredConfluenceClient {
	readonly content = new Api.Content(this);
	readonly space = new Api.Space(this);
	readonly contentAttachments = new Attachments(this);
	readonly contentLabels = new Api.ContentLabels(this);
	readonly users = new Api.Users(this);

	/**
	 * Attachment id → file name, from every attachment seen so far. Storage format
	 * refers to an image by its name, and the library only knows the id.
	 */
	private readonly attachmentFileNames = new Map<string, string>();

	/** @param settings as returned by `runSettings`. */
	constructor(
		private readonly settings: ClientSettings,
		private readonly retryPolicy: RetryPolicy = DEFAULT_RETRY_POLICY,
	) {}

	/** The account the token belongs to. Throws when Confluence does not know it. */
	async currentAccount(): Promise<{ id: string; name: string }> {
		const user = (await this.users.getCurrentUser()) as { type?: string; accountId?: string; displayName?: string };
		if (user.type === "anonymous" || !user.accountId) {
			throw new Error(
				"Confluence did not recognise the Personal Access Token, and treats this connection as anonymous.",
			);
		}
		return { id: user.accountId, name: user.displayName ?? user.accountId };
	}

	async sendRequest<T>(cloudRequest: RequestConfig, _callback?: unknown): Promise<T> {
		const request = toDataCenterRequest(cloudRequest, (adf) => this.toStorage(adf));
		const { method, path } = request;
		try {
			const data = this.read(await this.send(request));
			addCloudFields(data, attachmentsPage(path));
			for (const [id, name] of attachmentNames(data)) this.attachmentFileNames.set(id, name);
			return data as T;
		} catch (error) {
			const answer = error instanceof HTTPError ? `\n${error.response.data.slice(0, 1000)}` : "";
			console.warn(`[Confluence API] ${method} ${path} failed. ${errorText(error)}${answer}`);
			throw error;
		}
	}

	private toStorage(adf: AdfNode): string {
		const { latexRendering } = this.settings;
		try {
			return convertAdfToStorageFormat(adf, { latexRendering, fileNames: this.attachmentFileNames });
		} catch (error) {
			throw new Error(`The page could not be converted to Confluence's storage format. ${errorText(error)}`);
		}
	}

	/** The JSON in a response. Throws when Confluence reports an error, or something else answers. */
	private read({ status, text }: RequestUrlResponse): unknown {
		if (status >= 400) throw new HTTPError({ status, data: text });
		if (!text.trim()) return {}; // a deletion has no answer
		try {
			return JSON.parse(text);
		} catch {
			throw new HTTPError(
				{ status, data: text },
				"The answer did not come from the Confluence REST API. Check the base URL, and whether a login page or a proxy is in the way.",
			);
		}
	}

	/**
	 * Send a request, and again after a rate limit, a gateway error or no answer.
	 *
	 * `requestUrl` cannot be cancelled, so after a timeout the request may still be
	 * carried out.
	 */
	private async send({ method, path, contentType, body }: DataCenterRequest): Promise<RequestUrlResponse> {
		const { accessToken, confluenceBaseUrl } = this.settings;
		const isUpload = typeof body === "object";
		this.debug(`${method} ${path}`, typeof body === "string" ? body : "");
		const request = {
			url: `${confluenceBaseUrl}/rest${path}`,
			method,
			headers: {
				"User-Agent": "Obsidian.md",
				Accept: "application/json",
				Authorization: `Bearer ${accessToken}`,
				"Content-Type": contentType,
				...(isUpload && { "X-Atlassian-Token": "no-check" }), // Data Center refuses an upload without it.
			},
			body,
			contentType,
			throw: false,
		};
		let unanswered: unknown;
		const response = await sendWithRetry(() => this.withTimeout(requestUrl(request)), {
			policy: this.retryPolicy,
			// Data Center may have stored the file already, and every further upload adds a version
			// to it. The other writes are safe to repeat: a page update names its version, and a page
			// that exists is not created twice.
			isRepeatable: !isUpload,
			onRetry: ({ retry, delay, status, error }) => {
				unanswered ??= error;
				const problem = error === undefined ? `HTTP ${status}` : errorText(error);
				console.warn(
					`[Confluence API] ${method} ${path}: ${problem}. Trying again in ${delay} ms (${retry + 1} of ${this.retryPolicy.retryMax}).`,
				);
			},
		});
		this.debug(`HTTP ${response.status} for ${method} ${path}`, response.text);
		if (response.status >= 400 && unanswered !== undefined && method !== "GET") {
			const problem = new HTTPError({ status: response.status, data: response.text });
			problem.message += ` (An earlier attempt got no answer, and may have been carried out: ${errorText(unanswered)})`;
			throw problem;
		}
		return response;
	}

	private async withTimeout<T>(promise: Promise<T>): Promise<T> {
		const ms = this.retryPolicy.timeoutMs;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<never>((_resolve, reject) => {
			timer = setTimeout(() => reject(new Error(`No answer from Confluence within ${ms} ms`)), ms);
		});
		try {
			return await Promise.race([promise, timeout]);
		} finally {
			clearTimeout(timer);
		}
	}

	private debug(line: string, content: string): void {
		if (!this.settings.debugLogging) return;
		const more = content.length > DEBUG_LENGTH ? `… (${content.length} characters)` : "";
		console.log(`[Confluence API] ${line}`, content.slice(0, DEBUG_LENGTH) + more);
	}
}

/** The name of the account that the settings connect as. Throws when they do not connect. */
export async function testConnection(stored: ObsidianPluginSettings): Promise<string> {
	const settings = runSettings(stored);
	const problem = connectionProblem(settings);
	if (problem) throw new Error(problem);
	return (await new DataCenterClient(settings).currentAccount()).name;
}

/**
 * The REST client for Confluence Data Center 9.2.
 *
 * It takes the place of confluence.js's own client, because Obsidian can only
 * reach another host through `requestUrl`. What Data Center needs differently from
 * Cloud is in dataCenterRequest.ts and dataCenterResponse.ts.
 */
import { Api, type Client, type RequestConfig } from "confluence.js";
import type { RequiredConfluenceClient } from "@markdown-confluence/lib";
import { requestUrl, type RequestUrlResponse } from "obsidian";
import { convertAdfToStorageFormat } from "./AdfToStorageFormat";
import { connectionProblem, type ConnectionSettings } from "./connection";
import {
	attachmentListPage,
	encodeBody,
	queryString,
	toDataCenterRequest,
	uploadedFileName,
	type EncodedBody,
} from "./dataCenterRequest";
import { addCloudFields, attachmentNames } from "./dataCenterResponse";
import { HTTPError } from "./httpError";
import type { AdfNode } from "./parsedPage";
import { DEFAULT_RETRY_POLICY, parseRetryAfter, runWithRetry, type RetryPolicy } from "./retry";
import { runSettings, type ObsidianPluginSettings } from "./settings";
import { errorText } from "./text";

type ClientSettings = ConnectionSettings & Pick<ObsidianPluginSettings, "debugLogging" | "latexRendering">;

/** How much of a request or response the debug log shows. */
const DEBUG_LENGTH = 2000;

export class DataCenterClient implements Client, RequiredConfluenceClient {
	readonly content = new Api.Content(this);
	readonly space = new Api.Space(this);
	readonly contentAttachments = new Api.ContentAttachments(this);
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
		const { method = "GET", url: path = "" } = request;
		const body = encodeBody(request.data);
		const pageId = attachmentListPage(path);
		try {
			const response = await this.send(method, path + queryString(request.params), body);
			const isRefusedUpload = response.status === 400 && method === "POST" && pageId !== undefined;
			const data = (isRefusedUpload && (await this.replaceAttachment(pageId, body))) || this.read(response);
			addCloudFields(data, pageId);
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

	/**
	 * Data Center refuses to add an attachment whose name is taken. Find the one that
	 * is there and give it the new content. Undefined when there is none, because the
	 * upload was then refused for another reason.
	 */
	private async replaceAttachment(pageId: string, body: EncodedBody): Promise<object | undefined> {
		const filename = uploadedFileName(body);
		if (filename === undefined) return undefined;
		const list = `/api/content/${pageId}/child/attachment`;
		const { results } = this.read(await this.send("GET", list + queryString({ filename, limit: 200 }))) as {
			results?: { id: string; title: string }[];
		};
		const existing = results?.find(({ title }) => title === filename);
		if (!existing) return undefined;
		const replaced = this.read(await this.send("POST", `${list}/${existing.id}/data`, body)) as object;
		return "results" in replaced ? replaced : { results: [replaced] }; // as an upload is answered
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
	 * `requestUrl` cannot be cancelled. After a timeout the request may still be
	 * carried out, which retry.ts takes into account.
	 */
	private async send(method: string, path: string, body = encodeBody(undefined)): Promise<RequestUrlResponse> {
		const { content, contentType } = body;
		const { accessToken, confluenceBaseUrl } = this.settings;
		const { retryBaseMs, retryMax } = this.retryPolicy;
		this.debug(`${method} ${path}`, typeof content === "string" ? content : "");
		let unanswered: unknown;
		const response = await runWithRetry<RequestUrlResponse>({
			retryMax,
			retryBaseMs,
			url: path,
			method,
			wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
			attempt: async () => {
				try {
					const response = await this.withTimeout(
						requestUrl({
							url: `${confluenceBaseUrl}/rest${path}`,
							method,
							headers: {
								"User-Agent": "Obsidian.md",
								Accept: "application/json",
								Authorization: `Bearer ${accessToken}`,
								"Content-Type": contentType,
								// Data Center refuses an upload without it.
								...(typeof content === "object" && { "X-Atlassian-Token": "no-check" }),
							},
							body: content,
							contentType,
							throw: false,
						}),
					);
					const retryAfter = response.headers?.["retry-after"] ?? response.headers?.["Retry-After"];
					return { response, status: response.status, retryAfterMs: parseRetryAfter(retryAfter) };
				} catch (error) {
					return { error };
				}
			},
			onRetry: ({ attempt, delay, status, error }) => {
				unanswered ??= error;
				const problem = error === undefined ? `HTTP ${status}` : errorText(error);
				console.warn(
					`[Confluence API] ${method} ${path}: ${problem}. Trying again in ${delay} ms (${attempt + 1} of ${retryMax}).`,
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

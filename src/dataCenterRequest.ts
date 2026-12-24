/**
 * Turns the requests of confluence.js and the publishing library, which are
 * written for Confluence Cloud, into ones that Data Center 9.2 accepts.
 */
import type { RequestConfig } from "confluence.js";
import type { AdfNode } from "./parsedPage";

const PAGE = /^\/api\/content(?:\/[^/]+)?\/?$/;
const ATTACHMENTS = /^\/api\/content\/([^/]+)\/child\/attachment\/?$/;

/** The page whose attachment list this path is, if it is one. */
export function attachmentListPage(path: string): string | undefined {
	return ATTACHMENTS.exec(path)?.[1];
}

/** @param toStorage converts an ADF document to storage format. */
export function toDataCenterRequest(request: RequestConfig, toStorage: (adf: AdfNode) => string): RequestConfig {
	const method = (request.method ?? "GET").toUpperCase();
	const path = request.url ?? "";

	// Data Center answers 405 to the PUT that creates or updates an attachment on
	// Cloud. Its POST only creates: see DataCenterClient.replaceAttachment.
	if (method === "PUT" && ATTACHMENTS.test(path)) return { ...request, method: "POST" };
	if ((method !== "PUT" && method !== "POST") || !PAGE.test(path) || !request.data) return { ...request, method };

	const data = { ...request.data };
	// Data Center ignores an ADF body without an error, which leaves the page empty.
	const adf = data.body?.atlas_doc_format;
	if (adf) {
		data.body = { storage: { value: toStorage(JSON.parse(adf.value)), representation: "storage" } };
	}
	// The library sends the whole chain, but the field is for the direct parent (F13).
	// The server this plugin is used with ignores it: see reparent.ts.
	if (method === "PUT" && Array.isArray(data.ancestors)) data.ancestors = data.ancestors.slice(-1);
	return { ...request, method, data };
}

/** `?expand=a,b&limit=5`, or "" when there are no parameters. */
export function queryString(parameters: Readonly<Record<string, unknown>> | undefined): string {
	const pairs = Object.entries(parameters ?? {}).filter(([, value]) => value !== undefined && value !== null);
	if (pairs.length === 0) return "";
	return `?${new URLSearchParams(pairs.map(([key, value]) => [key, String(value)]))}`; // arrays become "a,b"
}

export interface EncodedBody {
	contentType: string;
	/** JSON, or the bytes of an upload. */
	content: string | ArrayBuffer | undefined;
}

/** The part of the `form-data` package that confluence.js builds uploads with. */
interface FormData {
	getHeaders(): { "content-type": string };
	getBuffer(): Buffer;
}

export function encodeBody(data: unknown): EncodedBody {
	if (data === undefined) return { contentType: "application/json", content: undefined };
	const form = data as FormData;
	if (typeof form.getBuffer !== "function") return { contentType: "application/json", content: JSON.stringify(data) };
	const { buffer, byteOffset, byteLength } = form.getBuffer();
	return {
		contentType: form.getHeaders()["content-type"], // includes the boundary
		// A copy, because small Node buffers share one block of memory with others.
		content: buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer,
	};
}

/** The name of the file in an encoded upload. */
export function uploadedFileName({ content }: EncodedBody): string | undefined {
	if (typeof content !== "object") return undefined;
	return /name="file"; filename="([^"]*)"/.exec(Buffer.from(content).toString("utf8"))?.[1];
}

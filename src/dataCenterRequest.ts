/**
 * Turns the requests of confluence.js and the publishing library, which are
 * written for Confluence Cloud, into ones that Data Center 9.2 accepts.
 */
import type { RequestConfig } from "confluence.js";
import type { AdfNode } from "./parsedPage";

const PAGE = /^\/api\/content(?:\/[^/]+)?\/?$/;
const ATTACHMENTS = /^\/api\/content\/([^/]+)\/child\/attachment(?:[/?]|$)/;

/** A request as it is sent. */
export interface DataCenterRequest {
	method: string;
	/** With the query. */
	path: string;
	contentType: string;
	/** JSON, or the bytes of an upload. */
	body: string | ArrayBuffer | undefined;
}

/** The page whose attachments this path is about, if it is about any. */
export function attachmentsPage(path: string): string | undefined {
	return ATTACHMENTS.exec(path)?.[1];
}

/** @param toStorage converts an ADF document to storage format. */
export function toDataCenterRequest(
	{ method = "GET", url = "", params, data }: RequestConfig,
	toStorage: (adf: AdfNode) => string,
): DataCenterRequest {
	const isPageWrite = (method === "PUT" || method === "POST") && PAGE.test(url) && data;
	return {
		method,
		path: url + queryString(params),
		...encodeBody(isPageWrite ? pageData(method, data, toStorage) : data),
	};
}

function pageData(method: string, page: any, toStorage: (adf: AdfNode) => string): object {
	const data = { ...page };
	// Data Center ignores an ADF body without an error, which leaves the page empty.
	const adf = data.body?.atlas_doc_format;
	if (adf) {
		data.body = { storage: { value: toStorage(JSON.parse(adf.value)), representation: "storage" } };
	}
	// The library sends the whole chain, but the field is for the direct parent (F13).
	// The server this plugin is used with ignores it: see reparent.ts.
	if (method === "PUT" && Array.isArray(data.ancestors)) data.ancestors = data.ancestors.slice(-1);
	return data;
}

/** `?expand=a,b&limit=5`, or "" when there are no parameters. */
function queryString(parameters: Readonly<Record<string, unknown>> | undefined): string {
	const pairs = Object.entries(parameters ?? {}).filter(([, value]) => value !== undefined && value !== null);
	if (pairs.length === 0) return "";
	return `?${new URLSearchParams(pairs.map(([key, value]) => [key, String(value)]))}`; // arrays become "a,b"
}

/** The part of the `form-data` package that confluence.js builds uploads with. */
interface FormData {
	getHeaders(): { "content-type": string };
	getBuffer(): Buffer;
}

function encodeBody(data: unknown): Pick<DataCenterRequest, "contentType" | "body"> {
	if (data === undefined) return { contentType: "application/json", body: undefined };
	const form = data as FormData;
	if (typeof form.getBuffer !== "function") return { contentType: "application/json", body: JSON.stringify(data) };
	const { buffer, byteOffset, byteLength } = form.getBuffer();
	return {
		contentType: form.getHeaders()["content-type"], // includes the boundary
		// A copy, because small Node buffers share one block of memory with others.
		body: buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer,
	};
}

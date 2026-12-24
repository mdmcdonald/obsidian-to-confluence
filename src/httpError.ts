/** Error responses from Confluence, in words that help whoever has to act on them. */

const MAX_DETAIL_LENGTH = 300;

/**
 * Say what Confluence answered: its own message when it sent one, and otherwise
 * the text of the page, which is then usually from a proxy or a login screen.
 */
export function describeHttpError(status: number, body: string): string {
	const detail = confluenceMessage(body) ?? plainText(body);
	return `HTTP ${status}${detail ? `: ${detail}` : " (no explanation given)"}`;
}

/** The message in Confluence's JSON error format, with its list of details. */
function confluenceMessage(body: string): string | undefined {
	let error: any;
	try {
		error = JSON.parse(body);
	} catch {
		return undefined;
	}
	const errors: any[] = Array.isArray(error?.data?.errors) ? error.data.errors : [];
	const details = errors.map((detail) => detail?.message?.translation ?? detail?.message?.key);
	const parts = [error?.message, ...details].filter((part) => typeof part === "string" && part.trim() !== "");
	return parts.length > 0 ? [...new Set(parts)].join("; ") : undefined;
}

function plainText(body: string): string {
	const text = body
		.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
		.replace(/<[^>]*>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return text.length > MAX_DETAIL_LENGTH ? `${text.slice(0, MAX_DETAIL_LENGTH)}…` : text;
}

/** Thrown for every answer that is not usable. The library reads `response.status`. */
export class HTTPError extends Error {
	constructor(
		readonly response: { status: number; data: string },
		message = describeHttpError(response.status, response.data),
	) {
		super(message);
	}
}

/**
 * Whether Confluence itself says that a page does not exist, or is hidden from this
 * account. A 404 from anything else (a proxy, a wrong context path) says nothing
 * about the page, so it must not count.
 */
export function isPageNotFound(error: unknown): boolean {
	if (!(error instanceof HTTPError) || error.response.status !== 404) return false;
	try {
		return JSON.parse(error.response.data)?.statusCode === 404;
	} catch {
		return false;
	}
}

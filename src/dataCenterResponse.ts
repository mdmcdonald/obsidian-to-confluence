/**
 * Adds the fields that the publishing library expects from Confluence Cloud and
 * Data Center does not send. The library fails, or uploads every image again,
 * without them.
 */

type Json = Record<string, any>;

function isObject(value: unknown): value is Json {
	return typeof value === "object" && value !== null;
}

/**
 * Changes `data` in place.
 *
 * @param pageId the page the attachments in `data` belong to, when it was asked for
 *   a page's attachments. Data Center leaves that out.
 */
export function addCloudFields(data: unknown, pageId?: string): void {
	if (!isObject(data)) return;
	// Cloud identifies people by account id, Data Center by user name.
	if ("username" in data) data.accountId ??= data.username;
	if (data.type === "attachment" && "id" in data) {
		if (pageId !== undefined) data.container ??= { id: pageId, type: "page" };
		data.extensions ??= {};
		data.extensions.fileId ??= data.id;
		if (data.container?.id) data.extensions.collectionName ??= `contentId-${data.container.id}`;
		// The library keeps the hash of the file here, and skips an unchanged one.
		data.metadata ??= {};
		data.metadata.comment ??= "";
	}
	for (const value of Object.values(data)) addCloudFields(value, pageId);
}

/** File id → file name of every attachment in a response. */
export function attachmentNames(data: unknown): [string, string][] {
	const results = isObject(data) && Array.isArray(data.results) ? data.results : [];
	return results
		.filter((item) => isObject(item) && item.type === "attachment" && item.id && item.title)
		.flatMap(({ id, title, extensions }): [string, string][] => [
			[String(id), String(title)],
			[String(extensions?.fileId ?? id), String(title)],
		]);
}

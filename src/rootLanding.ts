/**
 * Whether the root landing note may be written into the configured parent page
 * (F7). Someone made that page by hand, so its content is only replaced when
 * nobody would lose anything.
 */

export interface ParentPage {
	id: string;
	title: string;
	spaceKey: string;
	version: number;
	/** The body in storage format. */
	body: string;
	/** The pages above it. */
	ancestorIds: string[];
	/** Account that last edited the page. */
	lastEditor: string | undefined;
}

/** Whether a storage-format body shows a reader anything, be it text, a macro or an image. */
export function hasContent(body: string): boolean {
	if (/<(?:ac|ri):|<img\b/i.test(body)) return true;
	return (
		body
			.replace(/<[^>]*>/g, "")
			.replace(/&(?:nbsp|#160|#xa0);/gi, " ")
			.trim() !== ""
	);
}

/** Why the page must be left alone, or undefined when it may be replaced. */
export function rootLandingRefusal(
	page: Pick<ParentPage, "body" | "lastEditor">,
	accountId: string,
): string | undefined {
	if (!hasContent(page.body) || page.lastEditor === accountId) return undefined;
	return `the parent page has content last edited by ${page.lastEditor ?? "an unknown account"}`;
}

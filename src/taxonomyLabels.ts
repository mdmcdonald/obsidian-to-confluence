/**
 * The Confluence labels of a page, from its note's frontmatter. Unlike the Page
 * Properties panel, labels are links, and feed label search, the Content by Label
 * macro and the label pages.
 */
import { wikilinkValue } from "./linkSyntax";
import { baseName } from "./paths";
import type { PropertyLine } from "./propertyLists";
import { stringList, stripQuotes, withoutNamespace } from "./text";

/** Confluence truncates long labels; 255 is the documented ceiling. */
export const MAX_LABEL_LENGTH = 255;

/**
 * Slugify a taxonomy term / scalar into a Confluence-label-safe token. Confluence
 * labels can't contain spaces and are effectively lowercase, so we strip a leading
 * `namespace:` prefix, lowercase, and collapse every run of non-alphanumeric
 * characters to a single hyphen — e.g. "Machine Learning" → "machine-learning",
 * "Risk & Compliance" → "risk-compliance". Unicode letters/digits are preserved
 * (`\p{L}\p{N}`), so accented and non-Latin terms survive. Returns "" if nothing
 * usable remains (caller drops empties).
 */
export function slugifyLabel(value: unknown): string {
	return withoutNamespace(stripQuotes(String(value ?? "")))
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-") // any run of non-alnum → single hyphen
		.replace(/^-+|-+$/g, "") // trim leading/trailing hyphens
		.slice(0, MAX_LABEL_LENGTH)
		.replace(/-+$/g, ""); // a slice can leave a trailing hyphen
}

/** The text of a value: a `[[link]]` counts as what a reader sees of it. */
function termOf(value: string): string {
	const link = wikilinkValue(value);
	return link ? (link.alias ?? baseName(link.pageName)) : value;
}

/**
 * Work out the labels of one page: one for each value of each listed property. The text
 * after the colon goes in front, so that `type: hub` (`type-hub`) and the tag `hub` can
 * exist side by side.
 *
 * @param vocabulary the tags that are allowed, with or without the text in front. When it
 *   is empty, every tag is. The values of other properties are never checked.
 */
export function derivePageLabels(
	frontmatter: Readonly<Record<string, unknown>>,
	lines: readonly PropertyLine[],
	vocabulary: ReadonlySet<string>,
): { labels: string[]; dropped: string[] } {
	const labels = new Set<string>();
	const dropped = new Set<string>();
	for (const { property, text, isReverse } of lines) {
		if (isReverse) continue;
		const prefix = text.toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, "-");
		for (const term of stringList(frontmatter[property]).map((value) => slugifyLabel(termOf(value)))) {
			if (term === "") continue;
			const label = `${prefix}${term}`.slice(0, MAX_LABEL_LENGTH);
			const isAllowed =
				property !== "tags" || vocabulary.size === 0 || vocabulary.has(term) || vocabulary.has(slugifyLabel(label));
			(isAllowed ? labels : dropped).add(label);
		}
	}
	return { labels: [...labels], dropped: [...dropped].filter((label) => !labels.has(label)) };
}

/**
 * The terms of a vocabulary file, as labels: every value in any of its lists, however
 * the lists are grouped. An entry with properties, such as `- name: radar`, counts as
 * its first one.
 *
 * @param yaml the parsed file.
 */
export function vocabularyOf(yaml: unknown): Set<string> {
	const terms = new Set<string>();
	const read = (value: unknown, isTerm: boolean): void => {
		if (Array.isArray(value)) value.forEach((entry) => read(entry, true));
		else if (typeof value === "object" && value !== null)
			Object.values(value).forEach((child, at) => read(child, isTerm && at === 0));
		else if (isTerm) terms.add(slugifyLabel(value));
	};
	read(yaml, false);
	terms.delete("");
	return terms;
}

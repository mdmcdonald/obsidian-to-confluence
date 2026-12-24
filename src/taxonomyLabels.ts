/**
 * The Confluence labels of a page, from its note's frontmatter. Unlike the Page
 * Properties panel, labels are links, and feed label search, the Content by Label
 * macro and the label pages.
 */
import type { ObsidianPluginSettings } from "./settings";
import { stringList, stripQuotes } from "./text";

/** The frontmatter fields that can become labels, in the order their labels come. */
export const LABEL_FIELDS = ["tags", "subject", "type", "domain", "status", "lifecycle_phase"] as const;

export type LabelField = (typeof LABEL_FIELDS)[number];

/** Which frontmatter fields become labels. */
export type LabelSources = Record<LabelField, boolean>;

export type LabelPolicy = Pick<
	ObsidianPluginSettings,
	"mapTaxonomyToLabels" | "labelSources" | "labelPrefixes" | "labelMaxPerPage"
>;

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
	return stripQuotes(String(value ?? ""))
		.replace(/^[a-z][a-z0-9]*:/i, "") // strip leading namespace prefix
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-") // any run of non-alnum → single hyphen
		.replace(/^-+|-+$/g, "") // trim leading/trailing hyphens
		.slice(0, MAX_LABEL_LENGTH)
		.replace(/-+$/g, ""); // a slice can leave a trailing hyphen
}

/**
 * Work out the labels of one page.
 *
 * Tags come first, never take a prefix, and apply even when the other fields are
 * not mapped to labels. A prefix lets `type: hub` (`type-hub`) and the tag `hub`
 * exist side by side.
 *
 * @param vocabulary the allowed terms, with or without their prefix. When it is
 *   empty, every term is allowed.
 */
export function derivePageLabels(
	frontmatter: Readonly<Record<string, unknown>>,
	{ mapTaxonomyToLabels, labelSources, labelPrefixes, labelMaxPerPage }: LabelPolicy,
	vocabulary: ReadonlySet<string>,
): { labels: string[]; dropped: string[] } {
	const labels = new Set<string>();
	const dropped = new Set<string>();
	for (const field of LABEL_FIELDS) {
		if (!labelSources[field] || (field !== "tags" && !mapTaxonomyToLabels)) continue;
		const prefix = field === "tags" ? "" : (labelPrefixes[field] ?? "");
		const value = field === "type" ? (frontmatter.type ?? frontmatter.document_type) : frontmatter[field];
		for (const term of stringList(value).map(slugifyLabel).filter(Boolean)) {
			const label = `${prefix}${term}`.slice(0, MAX_LABEL_LENGTH);
			const isAllowed = vocabulary.size === 0 || vocabulary.has(term) || vocabulary.has(slugifyLabel(label));
			(isAllowed ? labels : dropped).add(label);
		}
	}
	const kept = [...labels];
	return {
		labels: labelMaxPerPage > 0 ? kept.slice(0, labelMaxPerPage) : kept,
		dropped: [...dropped].filter((label) => !labels.has(label)),
	};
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

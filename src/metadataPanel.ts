/**
 * The panel at the top of a page that shows properties of its note. Which ones is a
 * setting. A value that names another published note is a link to its page (F12).
 */
import type { LinkResolver } from "./linkResolver";
import { wikilinkValue, type LinkDestination, type ReportLink } from "./linkSyntax";
import { readableName, valuesOf, type PropertyLine } from "./propertyLists";
import type { PublishIndex } from "./publishIndex";
import type { MetaField, MetaValue } from "./sentinels";

type Frontmatter = Readonly<Record<string, unknown>>;

/** `topic:machine-learning`, and the words in it. A web address or `doi:10.1000/1` is not one. */
const NAMESPACED_ID = /^[a-z][a-z0-9_-]*:(\p{L}[\p{L}\p{N}]*(?:[-_ ]+[\p{L}\p{N}]+)*)$/iu;
/** `in-progress` or `in_review`. Not `REQ-012` or `Read-Only`, where the hyphen belongs to the name. */
const LOWER_CASE_TERM = /^\p{Ll}+(?:[-_]+\p{Ll}+)+$/u;

/** Make an id or a term of a taxonomy readable. Any other value is shown as it is. */
export function readableValue(value: string): string {
	const words = NAMESPACED_ID.exec(value)?.[1] ?? (LOWER_CASE_TERM.test(value) ? value : undefined);
	return words?.replace(/[-_]+/g, " ") ?? value;
}

/** The panels of all pages in one publish. */
export class MetadataPanels {
	/** Reverse property → page title → titles of the pages that name that page in the property. */
	private readonly namedBy = new Map<string, Map<string, Set<string>>>();

	constructor(
		private readonly index: PublishIndex,
		private readonly lines: readonly PropertyLine[],
	) {
		for (const { property, isReverse } of lines) if (isReverse) this.namedBy.set(property, new Map());
	}

	/** Record which pages a note names, so that those can list it. */
	addNote(path: string, frontmatter: Frontmatter | undefined, links: LinkResolver): void {
		const title = this.index.titleOf(path);
		if (title === undefined) return;
		for (const [property, namedBy] of this.namedBy) {
			for (const value of valuesOf(frontmatter, property)) {
				const { link } = this.valueOf(value, path, links);
				if (link?.kind !== "page") continue;
				namedBy.set(link.title, (namedBy.get(link.title) ?? new Set()).add(title));
			}
		}
	}

	/** The panel's rows for one note. Empty when there is nothing to show. */
	panelFor(path: string, frontmatter: Frontmatter | undefined, links: LinkResolver, report: ReportLink): MetaField[] {
		const title = this.index.titleOf(path) ?? "";
		const rows = new Map<string, MetaValue[]>();
		for (const { property, text, isReverse } of this.lines) {
			const label = text || (isReverse ? `Linked from (${readableName(property)})` : readableName(property));
			// Properties with the same row name stand in for each other: the first one counts.
			if (rows.has(label)) continue;
			const values = isReverse
				? this.pagesNaming(title, property)
				: valuesOf(frontmatter, property).map((value) => this.valueOf(value, path, links, report));
			if (values.length > 0) rows.set(label, values);
		}
		return [...rows].map(([label, values]) => ({ label, values }));
	}

	private pagesNaming(title: string, property: string): MetaValue[] {
		return [...(this.namedBy.get(property)?.get(title) ?? [])]
			.sort((a, b) => a.localeCompare(b))
			.map((other) => ({ text: other, link: { kind: "page", title: other, display: other } }));
	}

	/** One value, as a link when it is one or names a note. A page never links to itself. */
	private valueOf(value: string, ownPath: string, links: LinkResolver, report?: ReportLink): MetaValue {
		const ownTitle = this.index.titleOf(ownPath) ?? "";
		const written = wikilinkValue(value);
		if (written) {
			const { pageName, anchor, alias } = written;
			if (pageName === "") return { text: alias ?? anchor ?? value };
			const destination = links.wikilink(pageName);
			const { problem } = destination;
			const withId = problem?.kind === "target-not-in-vault" ? this.noteWithId(pageName) : undefined;
			if (withId) return toValue(alias ?? withId.title, withId.destination, ownTitle, anchor);
			if (problem) report?.(problem.kind, pageName, problem.detail ?? alias);
			return toValue(alias ?? pageName, destination, ownTitle, anchor);
		}
		if (/^https?:\/\/\S+$/i.test(value)) return { text: value, url: value };
		const text = readableValue(value);
		// A number, such as a year, is not meant as the name of a note.
		if (this.index.pathsWithId(value).includes(ownPath) || /^\d+$/.test(value)) return { text };
		const named = links.note(value);
		if (isCertain(named, value)) return toValue(value, named, ownTitle);
		const withId = this.noteWithId(value);
		return withId ? toValue(withId.title, withId.destination, ownTitle) : { text };
	}

	/**
	 * The one note that has this id. Its title is without what was added to make it
	 * unique, which says nothing to a reader.
	 */
	private noteWithId(id: string): { title: string; destination: LinkDestination } | undefined {
		const [path, another] = this.index.pathsWithId(id);
		const title = path === undefined || another !== undefined ? undefined : this.index.titleOf(path);
		if (title === undefined) return undefined;
		return { title: this.index.plainTitleOf(path) ?? title, destination: { kind: "page", title } };
	}
}

/** Whether a value that is not written as a link is the name of one published note. */
function isCertain({ kind, problem }: LinkDestination, value: string): boolean {
	if (kind !== "page") return false;
	// Another note than Obsidian's choice, but the only published one with this name. For
	// a value such as "input/output", that would be any note called "output".
	return problem === undefined || (problem.kind === "ambiguous-stem-resolved" && !value.includes("/"));
}

function toValue(text: string, destination: LinkDestination, ownTitle: string, anchor?: string): MetaValue {
	if (destination.kind === "attachment") {
		return { text, link: { kind: "attachment", filename: destination.filename, display: text } };
	}
	if (destination.kind === "text" || destination.title === ownTitle) return { text };
	return { text, link: { kind: "page", title: destination.title, anchor, display: text } };
}

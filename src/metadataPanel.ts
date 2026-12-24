/**
 * The panel at the top of a page that shows the note's frontmatter: plain values
 * for taxonomy terms, links for relationships to other published notes (F12).
 */
import type { LinkResolver } from "./linkResolver";
import { parseWikilink, type LinkDestination, type ReportLink } from "./linkSyntax";
import type { PublishIndex } from "./publishIndex";
import type { MetaField, MetaValue } from "./sentinels";
import { stringList, stripQuotes, withoutNamespace } from "./text";

type Frontmatter = Readonly<Record<string, unknown>>;

/** Frontmatter fields shown as plain text, in display order. */
const TERM_FIELDS: readonly [key: string, label: string][] = [
	["id", "ID"],
	["status", "Status"],
	["lifecycle_phase", "Lifecycle"],
	["domain", "Domain"],
	["authorship", "Authorship"],
	["subject", "Subject"],
];

/** Frontmatter fields that name other notes, in display order. */
const RELATIONSHIP_FIELDS: readonly [key: string, label: string][] = [
	["parent", "Parent"],
	["specializationOf", "Specialisation of"],
	["wasInfluencedBy", "Influenced by"],
	["requires", "Requires"],
	["references", "References"],
	// SKOS/Dublin-Core style predicates for decomposition and conformance.
	["is-part-of", "Part of"],
	["has-part", "Has part"],
	["conforms-to", "Conforms to"],
	["replaces", "Replaces"],
	["broader", "Broader"],
	["related", "Related"],
	["capabilities", "Capabilities"],
	["external_interfaces", "External interfaces"],
];

/** Make a graph id or taxonomy term readable: drop its namespace and its hyphens. */
export function humaniseTerm(term: string): string {
	const value = stripQuotes(term);
	if (/^https?:\/\//i.test(value)) return value;
	return withoutNamespace(value).replace(/--/g, " ").replace(/[_-]/g, " ").trim();
}

interface Reference {
	name: string;
	anchor?: string;
	alias?: string;
	/** Written as [[a link]], so it was meant to lead somewhere. */
	isLink: boolean;
	/** What to show when no page has this name. */
	fallback: string;
}

/** A relationship value: `[[Note#Heading|alias]]`, a file name, or a graph id such as `se:Radar`. */
function parseReference(value: string): Reference {
	const link = /^\[\[(.+?)\]\]$/.exec(value);
	const { pageName, anchor, alias } = parseWikilink(link?.[1] ?? value);
	const fallback = alias ?? humaniseTerm(link ? pageName : value);
	return { name: pageName, anchor, alias, isLink: link !== null, fallback };
}

/** Finds the page a relationship names: by file name, else by graph id. */
export class Relationships {
	/** Page title → titles of the pages whose `parent` names it. */
	private readonly parts = new Map<string, Set<string>>();

	constructor(private readonly index: PublishIndex) {}

	/** Record that a note names its parent, so that the parent can list it. */
	addNote(path: string, frontmatter: Frontmatter | undefined, links: LinkResolver): void {
		const title = this.index.titleOf(path);
		if (title === undefined) return;
		for (const value of stringList(frontmatter?.["parent"])) {
			const { destination } = this.find(parseReference(value).name, links);
			if (destination.kind !== "page" || destination.title === title) continue;
			this.parts.set(destination.title, (this.parts.get(destination.title) ?? new Set()).add(title));
		}
	}

	private find(name: string, links: LinkResolver): { destination: LinkDestination; byId: boolean } {
		const byName = links.note(name);
		if (byName.kind === "page") return { destination: byName, byId: false };
		const title = this.index.titleOfId(name);
		return title === undefined
			? { destination: byName, byId: false }
			: { destination: { kind: "page", title }, byId: true };
	}

	/** The panel's rows for one note. Empty when there is nothing to show. */
	panelFor(path: string, frontmatter: Frontmatter | undefined, links: LinkResolver, report: ReportLink): MetaField[] {
		const terms = (value: unknown): MetaValue[] =>
			stringList(value).map((term) => ({
				text: term.startsWith("[[") ? parseReference(term).fallback : humaniseTerm(term),
			}));
		const related = (value: string): MetaValue => {
			const reference = parseReference(value);
			const { destination, byId } = this.find(reference.name, links);
			// A bare value need not be a note: it can be a standard or a graph id
			// defined elsewhere.
			if (destination.problem && (destination.kind === "page" || reference.isLink)) {
				report(destination.problem.kind, reference.name, destination.problem.detail ?? reference.alias);
			}
			if (destination.kind !== "page") return { text: reference.fallback };
			const display = reference.alias ?? (byId ? destination.title : reference.name);
			return { text: display, link: { kind: "page", title: destination.title, anchor: reference.anchor, display } };
		};
		const parts = [...(this.parts.get(this.index.titleOf(path) ?? "") ?? [])].sort((a, b) => a.localeCompare(b));

		const type = frontmatter?.["type"] ?? frontmatter?.["document_type"];
		const fields: MetaField[] = [
			{ label: "Type", values: terms(type) },
			...TERM_FIELDS.map(([key, label]) => ({ label, values: terms(frontmatter?.[key]) })),
			...RELATIONSHIP_FIELDS.map(([key, label]) => ({ label, values: stringList(frontmatter?.[key]).map(related) })),
			{
				label: "Decomposed into",
				values: parts.map((title) => ({ text: title, link: { kind: "page", title, display: title } })),
			},
		];
		return fields.filter(({ values }) => values.length > 0);
	}
}

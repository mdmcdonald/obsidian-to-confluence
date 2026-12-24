/**
 * The two settings that name properties of a note, for the metadata panel and for the
 * labels: one property on each line, and after a colon what belongs to it.
 */
import { withoutNamespace } from "./text";

export interface PropertyLine {
	/** The property's name, as in the notes. */
	property: string;
	/** What is after the colon: the name of a row, or what stands in front of a label. */
	text: string;
	/** Written as `<property`: not this note's property, but the notes that name this one in it. */
	isReverse: boolean;
}

/** The names that the panel had before it was a setting. */
export const DEFAULT_PANEL_PROPERTIES: readonly string[] = [
	"type",
	"document_type: Type",
	"id: ID",
	"status",
	"lifecycle_phase: Lifecycle",
	"domain",
	"authorship",
	"subject",
	"parent",
	"specializationOf: Specialisation of",
	"wasInfluencedBy: Influenced by",
	"requires",
	"references",
	"is-part-of: Part of",
	"has-part",
	"conforms-to",
	"replaces",
	"broader",
	"related",
	"capabilities",
	"external_interfaces",
	"<parent: Decomposed into",
];

/** Read the lines of a property list. A line without a property is left out. */
export function parsePropertyLines(lines: readonly string[]): PropertyLine[] {
	return lines.flatMap((line) => {
		// As in YAML, a colon with a text right behind it is part of the name, as in "dc:title".
		const [, reverse, property, text = ""] = /^\s*(<?)\s*([^]*?)\s*(?::(?:\s+([^]*))?)?$/.exec(line.trimEnd())!;
		return property === "" ? [] : [{ property, text, isReverse: reverse !== "" }];
	});
}

/** The name of a property as a reader would write it: "is-part-of" becomes "Is part of". */
export function readableName(property: string): string {
	const name = withoutNamespace(property).replace(/[-_]+/g, " ").trim() || property;
	return name.charAt(0).toUpperCase() + name.slice(1);
}

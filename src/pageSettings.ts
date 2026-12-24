/**
 * The fields of the page settings form: what a note's frontmatter says now, whether a
 * value is valid, and what to write back.
 */
import { ConfluencePageConfig } from "@markdown-confluence/lib";
import { stringList } from "./text";

const CONFIG = ConfluencePageConfig.conniePerPageConfig;

export type PageSettingName = keyof typeof CONFIG;
export const PAGE_SETTING_NAMES = Object.keys(CONFIG) as PageSettingName[];

export type FieldValue = string | boolean | string[];

export interface PageField {
	value: FieldValue;
	/** Write the value into the note. */
	isSet: boolean;
}

export type PageFields = Record<PageSettingName, PageField>;

export function pageFields(frontmatter: Readonly<Record<string, unknown>> = {}): PageFields {
	const fields = PAGE_SETTING_NAMES.map((name) => {
		const written = frontmatter[CONFIG[name].key] ?? undefined;
		return [name, { value: fieldValue(name, written), isSet: written !== undefined }];
	});
	return Object.fromEntries(fields) as PageFields;
}

function fieldValue(name: PageSettingName, written: unknown): FieldValue {
	const { inputType, default: standard } = CONFIG[name];
	switch (inputType) {
		case "boolean":
			return written === undefined ? standard === true : String(written) === "true";
		case "array-text":
			return stringList(written);
		default:
			return String(written ?? standard ?? "");
	}
}

/** What is wrong with a field. An empty text is fine, because it takes the property out. */
export function fieldErrors(name: PageSettingName, { value, isSet }: PageField): string[] {
	if (!isSet || value === "") return [];
	const { valid, errors } = CONFIG[name].inputValidator(value as never);
	return valid ? [] : errors.map(({ message }) => message);
}

/** The values to write into the note, where undefined takes the property out. */
export function valuesToWrite(fields: PageFields): Partial<ConfluencePageConfig.ConfluencePerPageAllValues> {
	const values = PAGE_SETTING_NAMES.filter((name) => fields[name].isSet).map((name) => {
		const { value } = fields[name];
		if (Array.isArray(value)) return [name, stringList(value)];
		return [name, value === "" ? undefined : value];
	});
	return Object.fromEntries(values) as Partial<ConfluencePageConfig.ConfluencePerPageAllValues>;
}

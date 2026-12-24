/** What is different between the pages of two publishes of the same notes. */

export interface PublishedPage {
	/** Vault path of its note. */
	note: string;
	title: string;
	/** The titles of the pages above it. */
	place: string;
	labels: string[];
	attachments: string[];
	/** In storage format. */
	body: string;
}

const EXAMPLES = 5;
const CONTEXT = 100;

/** The part of two texts that is not the same, with a little of what is before it. */
function firstDifference(before: string, after: string): string {
	let at = 0;
	while (at < before.length && before[at] === after[at]) at++;
	const from = Math.max(0, at - CONTEXT / 2);
	return `…${before.slice(from, at + CONTEXT)}…\n      → …${after.slice(from, at + CONTEXT)}…`;
}

function section(name: string, lines: string[]): string {
	return [`${name}: ${lines.length}`, ...lines.slice(0, EXAMPLES).map((line) => `    ${line}`)].join("\n");
}

export function comparePages(before: readonly PublishedPage[], after: readonly PublishedPage[]): string {
	const old = new Map(before.map((page) => [page.note, page]));
	const now = new Map(after.map((page) => [page.note, page]));
	const both = after.flatMap((page) => (old.has(page.note) ? [[old.get(page.note)!, page] as const] : []));
	const changed = (field: "title" | "place" | "labels" | "attachments") =>
		section(
			`Changed ${field}`,
			both
				.filter(([a, b]) => String(a[field]) !== String(b[field]))
				.map(([a, b]) => `${b.note}: ${a[field] || "(none)"} → ${b[field] || "(none)"}`),
		);
	return [
		section(
			"Pages that are new",
			[...now.keys()].filter((note) => !old.has(note)),
		),
		section(
			"Pages that are gone",
			[...old.keys()].filter((note) => !now.has(note)),
		),
		changed("title"),
		changed("place"),
		changed("labels"),
		changed("attachments"),
		section(
			"Changed text",
			both.filter(([a, b]) => a.body !== b.body).map(([a, b]) => `${b.note}\n      ${firstDifference(a.body, b.body)}`),
		),
	].join("\n");
}

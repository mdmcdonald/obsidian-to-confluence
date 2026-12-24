/** Takes Markdown through every step between a note and the page that Confluence stores. */
import assert from "node:assert/strict";
import { prepareAdfToUpload } from "@markdown-confluence/lib/dist/AdfProcessing.js";
import { parseMarkdownToADF } from "@markdown-confluence/lib/dist/MdToADF.js";
import { convertAdfToStorageFormat, type StorageFormatOptions } from "../../src/AdfToStorageFormat";
import type { PageLinks } from "../../src/linkSyntax";
import { preprocessMarkdown } from "../../src/obsidianPreprocess";
import { completePage } from "../../src/parsedPage";

const SERVER = "https://confluence.example.test";

/** Notes that links can lead to, by path without ".md", with their headings. */
const PAGES: Record<string, string[]> = {
	Page: ["Intro", "Degraded-mode rules", "Use of `code`"],
	Other: ["My Heading", "C", "C++"],
	"my file (v2)": [],
};
const IMAGES = ["img.png", "my image (1).png"];

const missing = { kind: "text", problem: { kind: "target-not-in-vault" } } as const;
const pageLink = (name: string) =>
	PAGES[name] ? ({ kind: "page", title: name, headings: PAGES[name] } as const) : missing;

export const LINKS: PageLinks = {
	headings: ["Local Heading"],
	wikilink: pageLink,
	relativeLink: (target) =>
		target.endsWith(".py") ? { kind: "attachment", filename: target } : pageLink(target.replace(/\.md$/, "")),
	image: (target) => (IMAGES.includes(target) ? target : undefined),
};

export interface Rendered {
	/** The page in storage format. */
	page: string;
	/** `kind: target` of every problem reported. */
	problems: string[];
	/** Text the library dropped. */
	lost: string[];
}

export function render(markdown: string, options?: StorageFormatOptions): Rendered {
	const problems: string[] = [];
	const prepared = preprocessMarkdown(markdown, LINKS, (kind, target) => void problems.push(`${kind}: ${target}`));
	const contents = parseMarkdownToADF(prepared, SERVER);
	const lost: string[] = [];
	completePage(contents, prepared, SERVER, (kind, text) => {
		if (kind === "content-dropped") lost.push(text);
		else problems.push(`${kind}: ${text}`);
	});
	const node = {
		file: { fileName: "Note.md", contents },
		existingPageData: { adfContent: { type: "doc", content: [] } },
	};
	prepareAdfToUpload([node] as never, { confluenceBaseUrl: SERVER } as never);
	// The library sends JSON, which turns a deleted mark into null. An image has got an ID by then.
	const sent = JSON.parse(JSON.stringify(node.file.contents), (_key, value) =>
		value?.type === "file" ? { ...value, id: value.url.replace("file://", "") } : value,
	);
	const fileNames = new Map(IMAGES.map((image) => [image, image]));
	const page = convertAdfToStorageFormat(sent, { fileNames, ...options });
	assertWellFormed(page);
	return { page, problems, lost };
}

/** Confluence refuses a page that is not well-formed XML. */
export function assertWellFormed(xml: string): void {
	const open: string[] = [];
	const token = /<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([\w:-]+)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|[^<]+|</g;
	for (const [whole, slash, name, , selfClosing] of xml.matchAll(token)) {
		assert.ok(whole !== "<", `stray "<" in ${xml}`);

		assert.doesNotMatch(whole, /[\x00-\x08\x0B\x0C\x0E-\x1F]/, "a control character");
		if (name === undefined) {
			if (!whole.startsWith("<![CDATA[")) assert.doesNotMatch(whole, /&(?!(?:amp|lt|gt|quot|#\d+);)/, "a stray &");
		} else if (slash) {
			assert.equal(open.pop(), name, `</${name}> closes another tag in ${xml}`);
		} else if (!selfClosing) {
			open.push(name);
		}
	}
	assert.deepEqual(open, [], `unclosed tags in ${xml}`);
}

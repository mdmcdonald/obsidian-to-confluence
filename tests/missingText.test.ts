import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMarkdownToADF } from "@markdown-confluence/lib/dist/MdToADF.js";
import { missingText } from "../src/missingText";
import { completePage } from "../src/parsedPage";
import { encodeMark } from "../src/sentinels";

const page = (...texts: string[]) => ({ content: texts.map((text) => ({ content: [{ text }] })) });

test("text that is not on the page is found, in the order of the note", () => {
	assert.deepEqual(missingText("a\n\n- b\n- c\n\nd", page("a", "c")), ["b", "d"]);
	assert.deepEqual(missingText("same\n\nsame", page("same")), ["same"], "one of two equal paragraphs is missing");
});

test("text that is not on the page is reported when the page is completed", () => {
	const reported: string[] = [];
	completePage(page("a"), "a\n\nb", "https://confluence.example.test", (...problem) =>
		reported.push(problem.join(": ")),
	);
	assert.deepEqual(reported, ["content-dropped: b"]);
});

test("a short text that is missing does not hide or cause another", () => {
	assert.deepEqual(missingText("a\n\n1\n\n2\n\n1 or 2\n\nend", page("1 or 2", "end")), ["a", "1", "2"]);
	assert.deepEqual(missingText("i\n\nin it\n\nend", page("in it", "end")), ["i"]);
});

test("text that an image splits, and text only the page has, are not losses", () => {
	assert.deepEqual(missingText("before ![](a.png) after\n\nend", page("before", "after", "end")), []);
	assert.deepEqual(missingText("a\n\nb", page("Invalid Image Path", "a", "b")), []);
});

test("a missing link is named by its text", () => {
	const link = encodeMark({ link: { kind: "page", title: "Page", display: "the page" } });
	assert.deepEqual(missingText(`see ${link} and ${encodeMark({ maths: "x^2" })}`, page()), ["see the page and x^2"]);
	assert.deepEqual(missingText(encodeMark({ quote: { kind: "end" } }), page()), []);
});

test("a table is compared row by row, however the library divides its rows", () => {
	const table = "| a | b |\n|---|---|\n| x `|y|`; z | https://example.com/a|\n| [x] | 1 | 2 |";
	assert.deepEqual(missingText(table, page("a", "b", "x |y|; z", "https://example.com/a", "[x]", "1", "2")), []);
	assert.deepEqual(missingText(table, page("a", "b", "x", "1", "2")), ["| x |y|; z | https://example.com/a|"]);
	// The library takes no table with a column too few under the header for one.
	const paragraph = "| a | b | c |\n|---|---|\n| 1 | 2 | 3 |";
	assert.deepEqual(missingText(paragraph, page("| a | b | c | |---|---| | 1 | 2 | 3 |")), []);
});

test("text next to an address is told from it", () => {
	const card = (url: string, text: string) => ({
		content: [{ content: [{ type: "inlineCard", attrs: { url } }, { text }] }],
	});
	assert.deepEqual(missingText("<https://example.com>text", card("https://example.com", "text")), []);
	assert.deepEqual(missingText("https://example.com<br>text", card("https://example.com", "<br>text")), []);
	assert.deepEqual(missingText("<mailto:a@b.c> text", card("mailto:a@b.c", " text")), []);
	assert.deepEqual(missingText("<https://example.com>text", card("https://example.com", "")), [
		"https://example.com text",
	]);
});

test("an address ends where the library ends it", () => {
	for (const markdown of [
		"詳細(https://example.com/a)を参照",
		"https://example.com/a**b** c",
		"~~https://example.com/a~~ b",
		"|a|b|\n|---|---|\n|https://example.com/a|me@example.com|",
		"<https://example.com/a%20b> c",
		"https://example.com/a%\n2F%2Fexample.com%2Fb c",
		"<tel:123> [example/path](https://github.com/example/path) github.com/a/b",
	]) {
		assert.deepEqual(missingText(markdown, parseMarkdownToADF(markdown, "https://confluence.example.test")), []);
	}
	assert.deepEqual(missingText("see https://example.com/a now", page("see")), ["see https://example.com/a now"]);
});

test("a change of form is not a loss", () => {
	assert.deepEqual(missingText("- [x] done", page("✅ done")), []);
	assert.deepEqual(missingText("a **b**\nc -- d", page("a ", "b", " c – d")), []);
	assert.deepEqual(missingText("see https://example.com/a now", page("see ", " now")), []);
	assert.deepEqual(missingText("[[mention:12|Ann]]", page("@Ann Other")), []);
});

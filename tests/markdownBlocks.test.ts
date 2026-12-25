import assert from "node:assert/strict";
import { test } from "node:test";
import { firstHeading, outermostQuotes, visibleText } from "../src/markdownBlocks";
import { MaskedMarkdown } from "../src/maskedMarkdown";
import { ADDRESS_END } from "../src/sentinels";

test("the first heading is the first one a reader sees as such", () => {
	const first = (...lines: string[]) => firstHeading(lines.join("\n"));
	assert.deepEqual(first("```", "# not a heading", "```", "", "# Real one", "text"), { line: 4, text: "Real one" });
	assert.equal(first("## Section", "# Title")?.text, "Title", "a deeper heading is part of the text");
	assert.equal(first("````", "```", "# in code", "```", "````", "# Real")?.text, "Real");
	assert.equal(first("```", "~~~", "# in code", "```", "# Real")?.text, "Real");
	assert.equal(first("    # indented code", "# Real")?.text, "Real");
	assert.equal(first("> # quoted", "", "- # listed", "", "# Real")?.text, "Real");
	assert.equal(first("```", "# in a fence that never closes"), undefined);
	assert.equal(first("| a |", "|---|---|", "| 1 | 2 |", "", "# Real")?.text, "Real", "below a table");
	assert.equal(first("   # Closed #")?.text, "Closed");
	assert.equal(first("# About C#")?.text, "About C#");
});

test("only the outermost quotes are found, and none in code or a table", () => {
	assert.deepEqual(outermostQuotes("a\n\n> b\n> > c\n\n- > d\n"), [
		{ start: 2, end: 4, listIndent: 0, isBelowMarker: false },
		{ start: 5, end: 6, listIndent: 2, isBelowMarker: false },
	]);
	assert.deepEqual(outermostQuotes("```\n> a\n```\n\n| b |\n|---|\n| > 3 |"), []);
});

test("code is hidden, and comes back unchanged", () => {
	for (const markdown of [
		"para\n\n```js\ncode\n```\n\n`inline` and\n\n~~~\nfence\n~~~\n",
		"- a\n\n\t  ```\n\t  b\n\t  ```\n- `c` ``d ` e``",
		"text\n\n    indented\n\n\n    more\n",
		"| `a` | `b` |\n|---|---|\n| `c \\| d` | e |",
		"```\nnever closed `x`",
	]) {
		const note = new MaskedMarkdown(markdown);
		assert.doesNotMatch(note.text, /`|indented|fence/, markdown);
		assert.equal(note.reveal(note.text), markdown);
	}
});

test("the text of a note is what a reader sees, block by block", () => {
	const textOf = (markdown: string) => visibleText(markdown).map((text) => text.split(ADDRESS_END).join(""));
	assert.deepEqual(textOf("# T\n\na **b** `c`\nd\n\n- [e](x.md)\n\n```\nf\n```\n\n| g | h |\n|---|---|\n| i | |"), [
		"T",
		"a b c d",
		"e",
		"f\n",
		"| g | h |",
		"|---|---|",
		"| i | |",
	]);
});

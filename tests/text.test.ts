import { test } from "node:test";
import assert from "node:assert/strict";

import { noteBody, stringList, stripQuotes } from "../src/text";

test("stripQuotes removes only a matching pair around the whole value", () => {
	assert.equal(stripQuotes(' "Radar" '), "Radar");
	assert.equal(stripQuotes("'Radar'"), "Radar");
	assert.equal(stripQuotes(`"it's"`), "it's");
	for (const kept of ['What is "lift"', '"Radar" and "sonar"', "the engineers'", `"mixed'`, '"']) {
		assert.equal(stripQuotes(kept), kept);
	}
});

test("stringList reads one value or a list, and drops what is empty", () => {
	assert.deepEqual(stringList(undefined), []);
	assert.deepEqual(stringList("a, b"), ["a, b"]);
	assert.deepEqual(stringList(["'a'", null, 7, " ", { b: 1 }]), ["a", "7"]);
});

test("noteBody drops the frontmatter and the blank lines after it", () => {
	assert.equal(noteBody("---\ntitle: T\n---\n\n# Heading\n"), "# Heading\n");
	assert.equal(noteBody("---\r\ntitle: T\r\n---\r\n\r\n# Heading\r\n"), "# Heading\n");
	assert.equal(noteBody("---\n---\nText"), "Text");
	assert.equal(noteBody("a\rb\r\n\rc"), "a\nb\n\nc", "a line can also end in a carriage return alone");
	assert.equal(noteBody("---\ntitle: T\n---"), "");
	assert.equal(noteBody("\n  \nText"), "Text");
	assert.equal(noteBody("    code\n"), "    code\n", "indentation is content");
});

test("noteBody only takes a leading block for frontmatter", () => {
	assert.equal(noteBody("Text\n---\nMore\n---\n"), "Text\n---\nMore\n---\n");
	assert.equal(noteBody("---\nnever closed\n"), "---\nnever closed\n");
	assert.equal(noteBody("----\nText\n----\n"), "----\nText\n----\n");
	assert.equal(noteBody("---\ntitle: a---b\n---\nText"), "Text");
});

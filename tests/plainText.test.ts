import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeEntities, escapeMarkdown, plainText } from "../src/plainText";

test("formatting goes and its text stays", () => {
	assert.equal(plainText("a **b** *c* _d_ ~~e~~ ==f=="), "a b c d e f");
	assert.equal(plainText("***both*** and __this__"), "both and this");
	assert.equal(plainText("`x*y*z` and $\\alpha$"), "x*y*z and \\alpha");
	assert.equal(plainText("[a](b.md) [[c]] [[d|e]] ![[f.png]]"), "a c e f.png");
	assert.equal(plainText("H<sub>2</sub>O<br>&amp; &#8594; <x>"), "H2O & → <x>");
});

test("a character that only looks like formatting stays", () => {
	for (const text of ["2*3*4", "my_file_name", "a * b * c", "x == y", "1 ~ 2", "$5 and $6", "[note]"]) {
		assert.equal(plainText(text), text);
	}
});

test("escaped text reads the same as before", () => {
	for (const text of ["a*b*c", "[x](y)", "`code`", "a_b_", "<b>", "$x$", "a|b", "~~s~~ ==h==", "\\", "&amp;"]) {
		assert.equal(plainText(escapeMarkdown(text)), text);
	}
});

test("an entity is decoded once, so that a text about entities stays one", () => {
	assert.equal(decodeEntities("R &amp; D"), "R & D");
	assert.equal(decodeEntities("&amp;lt;"), "&lt;");
	assert.equal(decodeEntities("a &lt;b&gt; c \\*"), "a <b> c \\*");
	assert.equal(decodeEntities("&#39;q&#39; &#x27;r&#x27;"), "'q' 'r'");
});

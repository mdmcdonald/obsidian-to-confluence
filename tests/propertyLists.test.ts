import { test } from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_PANEL_PROPERTIES, parsePropertyLines, readableName } from "../src/propertyLists";

/** Each line as [property, text], with a "<" in front of a reverse one. */
const read = (...lines: string[]) =>
	parsePropertyLines(lines).map(({ property, text, isReverse }) => [`${isReverse ? "<" : ""}${property}`, text]);

test("a line is a property, and after a colon what belongs to it", () => {
	assert.deepEqual(
		read("status", "  id :  ID  ", "type: type-", "due date: Due: when", "<parent: Parts", "< requires"),
		[
			["status", ""],
			["id", "ID"],
			["type", "type-"],
			["due date", "Due: when"],
			["<parent", "Parts"],
			["<requires", ""],
		],
	);
});

test("a colon without a space behind it belongs to the name, as in YAML", () => {
	assert.deepEqual(read("dc:title", "dc:title: Title", "status:", "status:\r"), [
		["dc:title", ""],
		["dc:title", "Title"],
		["status", ""],
		["status", ""],
	]);
});

test("a line without a property is left out", () => {
	assert.deepEqual(read("", "   ", "<", ": Text", "<: Text"), []);
});

test("a property gets a name that a reader would write", () => {
	assert.deepEqual(
		["is-part-of", "external_interfaces", "status", "Due date", "dc:subject", "dueDate", "_"].map(readableName),
		["Is part of", "External interfaces", "Status", "Due date", "Subject", "DueDate", "_"],
	);
});

test("every line of the default panel is read", () => {
	assert.equal(parsePropertyLines(DEFAULT_PANEL_PROPERTIES).length, DEFAULT_PANEL_PROPERTIES.length);
});

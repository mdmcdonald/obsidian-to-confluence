import assert from "node:assert/strict";
import test from "node:test";
import { describeHttpError, HTTPError } from "../src/httpError";

test("gives the status and Confluence's own message", () => {
	const body = JSON.stringify({ statusCode: 403, message: "You may not edit this page", reason: "Forbidden" });
	assert.equal(describeHttpError(403, body), "HTTP 403: You may not edit this page");
});

test("adds the details of a validation error", () => {
	const body = JSON.stringify({
		message: "Could not create content",
		data: { errors: [{ message: { key: "title.too.long", translation: "The title is too long" } }, null, {}] },
	});
	assert.equal(describeHttpError(400, body), "HTTP 400: Could not create content; The title is too long");
});

test("uses the details alone when there is no message", () => {
	const body = JSON.stringify({ message: "", data: { errors: [{ message: { key: "title.taken" } }] } });
	assert.equal(describeHttpError(400, body), "HTTP 400: title.taken");
});

test("shows the text of a page that is not from the REST API, and not all of it", () => {
	const page = `<html><head><style>p { color: red }</style></head><body><h1>Bad gateway</h1>\n<p>${"x".repeat(5000)}</p>`;
	const message = describeHttpError(502, page);
	assert.match(message, /^HTTP 502: Bad gateway x+…$/);
	assert.ok(message.length < 350);
});

test("says so when there is no explanation", () => {
	assert.equal(describeHttpError(401, ""), "HTTP 401 (no explanation given)");
	assert.equal(describeHttpError(500, "null"), "HTTP 500: null");
});

test("keeps the status and the body for callers", () => {
	const error = new HTTPError({ status: 404, data: "{}" });
	assert.deepEqual(error.response, { status: 404, data: "{}" });
	assert.ok(error instanceof HTTPError);
});

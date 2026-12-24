import assert from "node:assert/strict";
import test from "node:test";
import { connectionProblem, publishProblem } from "../src/connection";

const SETTINGS = {
	confluenceBaseUrl: "https://confluence.example.test/context",
	confluenceParentId: "123",
	accessToken: "pat",
};

test("asks for the token when there is none", () => {
	assert.equal(publishProblem(SETTINGS), undefined);
	assert.match(connectionProblem({ ...SETTINGS, accessToken: "" }) ?? "", /Enter a Personal Access Token/);
});

test("rejects an address that is missing, incomplete or not HTTP", () => {
	const problem = (confluenceBaseUrl: string) => connectionProblem({ ...SETTINGS, confluenceBaseUrl }) ?? "";
	assert.match(problem(""), /Enter the Confluence base URL/);
	assert.match(problem("confluence.example.test"), /not a complete address/);
	assert.match(problem("file:///tmp/wiki"), /https:\/\/ or http:\/\//);
});

test("needs a parent page id to publish, but not to connect", () => {
	for (const confluenceParentId of ["", "0", "12a", "-1"]) {
		assert.equal(connectionProblem({ ...SETTINGS, confluenceParentId } as typeof SETTINGS), undefined);
		assert.match(publishProblem({ ...SETTINGS, confluenceParentId }) ?? "", /parent page ID/);
	}
});

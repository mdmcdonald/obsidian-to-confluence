import assert from "node:assert/strict";
import test from "node:test";
import { authorizationHeader, connectionProblem, publishProblem } from "../src/connection";

const withToken = {
	confluenceBaseUrl: "https://confluence.example.test/context",
	confluenceParentId: "123",
	usePersonalAccessToken: true,
	accessToken: "pat",
	atlassianUserName: "",
	atlassianPassword: "",
};
const withPassword = {
	...withToken,
	usePersonalAccessToken: false,
	accessToken: "",
	atlassianUserName: "publisher",
	atlassianPassword: "pässword",
};

test("accepts a token, or a user name and password", () => {
	assert.equal(publishProblem(withToken), undefined);
	assert.equal(publishProblem(withPassword), undefined);
});

test("asks for the credentials of the chosen method only", () => {
	assert.match(connectionProblem({ ...withPassword, usePersonalAccessToken: true }) ?? "", /Personal Access Token/);
	assert.match(connectionProblem({ ...withToken, usePersonalAccessToken: false }) ?? "", /username/);
	assert.match(connectionProblem({ ...withPassword, atlassianPassword: "" }) ?? "", /password/);
	assert.match(connectionProblem({ ...withToken, accessToken: "  " }) ?? "", /Personal Access Token/);
});

test("rejects an address that is missing, incomplete or not HTTP", () => {
	const problem = (confluenceBaseUrl: string) => connectionProblem({ ...withToken, confluenceBaseUrl }) ?? "";
	assert.match(problem(""), /Enter the Confluence base URL/);
	assert.match(problem("confluence.example.test"), /not a complete address/);
	assert.match(problem("file:///tmp/wiki"), /https:\/\/ or http:\/\//);
});

test("needs a parent page id to publish, but not to connect", () => {
	for (const confluenceParentId of ["", "0", "12a", "-1"]) {
		assert.equal(connectionProblem({ ...withToken, confluenceParentId } as typeof withToken), undefined);
		assert.match(publishProblem({ ...withToken, confluenceParentId }) ?? "", /parent page ID/);
	}
});

test("sends the token, or the user name and password in UTF-8", () => {
	assert.equal(authorizationHeader({ ...withToken, accessToken: " pat\n" }), "Bearer pat");
	const [scheme, credentials] = authorizationHeader(withPassword).split(" ");
	assert.equal(scheme, "Basic");
	assert.equal(Buffer.from(credentials, "base64").toString("utf8"), "publisher:pässword");
});

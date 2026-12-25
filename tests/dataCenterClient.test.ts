/** The client against a mock server: what it sends, and what the library gets back. */
import assert from "node:assert/strict";
import test from "node:test";
import { DataCenterClient, testConnection } from "../src/DataCenterClient";
import { DEFAULT_SETTINGS, type ObsidianPluginSettings } from "../src/settings";
import { failure, MockDataCenter, PARENT_ID, type MockRequest } from "./support/mockDataCenter";
import { setTransport } from "./support/obsidianStub";
import { quietly } from "./support/quietly";

const SETTINGS: ObsidianPluginSettings = {
	...DEFAULT_SETTINGS,
	confluenceBaseUrl: "https://confluence.example.test",
	accessToken: "pat",
};
const RETRIES = { retryMax: 2, retryBaseMs: 0, timeoutMs: 60_000 };

/** Run something with a client for a mock server, and collect what it logs. */
async function withServer(
	run: (client: DataCenterClient, dc: MockDataCenter, log: string[]) => Promise<void>,
	{ retries = RETRIES, ...settings }: Partial<ObsidianPluginSettings> & { retries?: typeof RETRIES } = {},
): Promise<void> {
	const dc = new MockDataCenter();
	setTransport(dc.transport);
	const log: string[] = [];
	await quietly(() => run(new DataCenterClient({ ...SETTINGS, ...settings }, retries), dc, log), log);
}

const text = (value: string) => ({
	version: 1,
	type: "doc",
	content: [{ type: "paragraph", content: [{ type: "text", text: value }] }],
});

const upload = (client: DataCenterClient, filename: string, comment: string) =>
	client.contentAttachments.createOrUpdateAttachments({
		id: PARENT_ID,
		attachments: [
			{ file: Buffer.from("image"), filename, comment, minorEdit: true, contentType: "image/png" } as never,
		],
	});

/** Answer the first requests that match with these replies, and model the rest. */
function replyWith(
	dc: MockDataCenter,
	matches: (request: MockRequest) => boolean,
	replies: (ReturnType<typeof failure> | Error)[],
): void {
	dc.intercept = (request) => {
		if (!matches(request)) return undefined;
		const reply = replies.shift();
		if (reply instanceof Error) throw reply;
		return reply;
	};
}

test("sends the token, and the page in storage format", () =>
	withServer(async (client, dc) => {
		await client.content.createContent({
			type: "page",
			title: "New",
			space: { key: "DOCS" },
			body: { atlas_doc_format: { value: JSON.stringify(text("Hello")), representation: "atlas_doc_format" } },
		} as never);
		const [request] = dc.requests;
		assert.equal(request.headers.Authorization, "Bearer pat");
		assert.equal(request.headers["Content-Type"], "application/json");
		assert.deepEqual(request.body.body, { storage: { value: "<p>Hello</p>", representation: "storage" } });
	}));

test("sends only the direct parent on an update", () =>
	withServer(async (client, dc) => {
		await client.content.updateContent({
			id: PARENT_ID,
			type: "page",
			title: "Home",
			version: { number: 2 },
			ancestors: [{ id: "1" }, { id: "2" }],
		} as never);
		assert.deepEqual(dc.requests[0].body.ancestors, [{ id: "2" }]);
	}));

test("joins list parameters, and leaves out missing ones", () =>
	withServer(async (client, dc) => {
		const search = { spaceKey: "DOCS", title: "Q&A: 100% +1", type: undefined, expand: ["space", "version"] };
		await client.content.getContent(search as never);
		const { query } = dc.requests[0];
		assert.equal(query.get("title"), "Q&A: 100% +1");
		assert.equal(query.get("expand"), "space,version");
		assert.equal(query.has("type"), false);
	}));

test("identifies people by user name, at every depth", () =>
	withServer(async (client) => {
		assert.deepEqual(await client.currentAccount(), { id: "publisher", name: "publisher" });
		const page = await client.content.getContentById({ id: PARENT_ID });
		assert.equal(page.version?.by?.accountId, "publisher");
	}));

test("uploads a file with the boundary in one Content-Type header", () =>
	withServer(async (client, dc) => {
		const { results } = await upload(client, "a.png", "hash-1");
		const [request] = dc.requests;
		assert.equal(request.method, "POST");
		assert.match(request.headers["Content-Type"], /^multipart\/form-data; boundary=-+\w+$/);
		assert.deepEqual(
			Object.keys(request.headers).filter((name) => name.toLowerCase() === "content-type"),
			["Content-Type"],
		);
		assert.equal(request.headers["X-Atlassian-Token"], "no-check");
		// What the library reads of the answer.
		const attachment = results[0] as unknown as Record<string, any>;
		assert.equal(attachment.extensions.fileId, attachment.id);
		assert.equal(attachment.container.id, PARENT_ID);
		assert.equal(attachment.extensions.collectionName, `contentId-${PARENT_ID}`);
	}));

test("replaces the content of an attachment whose name is taken", () =>
	withServer(async (client, dc) => {
		await upload(client, "a.png", "hash-1");
		const first = (await upload(client, "plan ü.png", "hash-1")).results[0];
		dc.requests = [];
		const { results } = await upload(client, "plan ü.png", "hash-2");
		assert.deepEqual(
			dc.requests.map(({ method, path }) => `${method} ${path}`),
			[
				`POST /api/content/${PARENT_ID}/child/attachment`,
				`GET /api/content/${PARENT_ID}/child/attachment`,
				`POST /api/content/${PARENT_ID}/child/attachment/${first.id}/data`,
			],
		);
		assert.equal(results[0].id, first.id);
		assert.equal((results[0] as unknown as Record<string, any>).container.id, PARENT_ID);
		assert.deepEqual(
			dc.page("Home").attachments.map(({ title, metadata }) => [title, metadata.comment]),
			[
				["a.png", "hash-1"],
				["plan ü.png", "hash-2"],
			],
		);
	}));

test("reports why the replacement failed, not that the name was taken", () =>
	withServer(async (client, dc) => {
		await upload(client, "a.png", "hash-1");
		replyWith(dc, ({ path }) => path.endsWith("/data"), [failure(413, "The file is too large")]);
		await assert.rejects(upload(client, "a.png", "hash-2"), /HTTP 413: The file is too large/);
	}));

test("sends a replacement again after a rate limit", () =>
	withServer(async (client, dc) => {
		await upload(client, "a.png", "hash-1");
		replyWith(dc, ({ path }) => path.endsWith("/data"), [failure(429, "Slow down")]);
		await upload(client, "a.png", "hash-2");
		assert.equal(dc.page("Home").attachments[0].metadata.comment, "hash-2");
	}));

test("sends an upload once when the server may have stored it", async () => {
	for (const [reply, problem] of [
		[failure(503, "Try later"), /HTTP 503/],
		[new Error("socket hang up"), /socket hang up/],
	] as const) {
		await withServer(async (client, dc) => {
			replyWith(dc, ({ method }) => method === "POST", [reply]);
			await assert.rejects(upload(client, "a.png", "hash"), problem);
			assert.equal(dc.requests.length, 1);
		});
	}
});

test("gives the attachments that it looks up what the library reads of them", () =>
	withServer(async (client) => {
		await upload(client, "a.png", "hash");
		const { results } = await client.contentAttachments.getAttachments({ id: PARENT_ID, filename: "a.png" });
		assert.equal((results[0] as unknown as Record<string, any>).container.id, PARENT_ID);
	}));

test("reports an upload that was refused for another reason", () =>
	withServer(async (client, dc) => {
		replyWith(dc, ({ method }) => method === "POST", [failure(400, "This file type is not allowed")]);
		await assert.rejects(upload(client, "a.exe", "hash"), /HTTP 400: This file type is not allowed/);
	}));

test("refers to an uploaded image by its file name", () =>
	withServer(async (client, dc) => {
		const { id } = (await upload(client, "a.png", "hash")).results[0];
		const media = { type: "media", attrs: { type: "file", id, collection: `contentId-${PARENT_ID}` } };
		const adf = { version: 1, type: "doc", content: [{ type: "mediaSingle", content: [media] }] };
		await client.content.updateContent({
			id: PARENT_ID,
			type: "page",
			title: "Home",
			version: { number: 2 },
			body: { atlas_doc_format: { value: JSON.stringify(adf), representation: "atlas_doc_format" } },
		} as never);
		assert.match(dc.page("Home").body, /ri:filename="a\.png"/);
	}));

test("returns an empty object for an empty answer", () =>
	withServer(async (client, dc) => {
		const page = dc.addPage({ title: "Old" });
		assert.deepEqual(await client.sendRequest({ url: `/api/content/${page.id}`, method: "DELETE" }), {});
	}));

test("explains an answer that is not from the REST API", () =>
	withServer(async (client, dc) => {
		dc.intercept = () => ({ status: 200, text: "<html><title>Log in</title></html>" });
		await assert.rejects(client.currentAccount(), /did not come from the Confluence REST API/);
	}));

test("logs a failure once, and no part of the token", () =>
	withServer(
		async (client, dc, log) => {
			dc.intercept = () => failure(401, "Bad credentials");
			await assert.rejects(client.currentAccount(), { message: "HTTP 401: Bad credentials" });
			assert.equal(log.filter((line) => line.includes("failed")).length, 1);
			assert.ok(!log.join("\n").includes("pat-secret"));
		},
		{ debugLogging: true, accessToken: "pat-secret" },
	));

test("says when an earlier attempt that got no answer may have been carried out", () =>
	withServer(async (client, dc) => {
		replyWith(dc, ({ method }) => method === "POST", [new Error("socket hang up"), failure(400, "Title is taken")]);
		await assert.rejects(client.content.createContent({ type: "page", title: "New" } as never), {
			message:
				"HTTP 400: Title is taken (An earlier attempt got no answer, and may have been carried out: socket hang up)",
			response: { status: 400, data: JSON.stringify({ statusCode: 400, message: "Title is taken" }) },
		});
	}));

test("stops waiting after the timeout", () =>
	withServer(
		async (client) => {
			setTransport(() => new Promise(() => {}));
			await assert.rejects(client.currentAccount(), /No answer from Confluence within 5 ms/);
		},
		{ retries: { ...RETRIES, retryMax: 1, timeoutMs: 5 } },
	));

test("the connection test names the account, or the problem", () =>
	withServer(async (_client, dc) => {
		dc.intercept = () => ({ status: 200, json: { type: "known", username: "jo", displayName: "Jo Bloggs" } });
		assert.equal(
			await testConnection({ ...SETTINGS, confluenceBaseUrl: " https://confluence.example.test/ " }),
			"Jo Bloggs",
		);
		await assert.rejects(testConnection({ ...SETTINGS, accessToken: "" }), /Enter a Personal Access Token/);
		dc.intercept = () => ({ status: 200, json: { type: "anonymous", displayName: "Anonymous" } });
		await assert.rejects(testConnection(SETTINGS), /did not recognise the Personal Access Token/);
	}));

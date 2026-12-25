/**
 * An in-memory Confluence Data Center, limited to the REST calls the plugin makes.
 *
 * It copies the behaviour that has mattered in practice: titles are unique in a
 * space, whatever their case, `ancestors` is ignored on create and update, only the move endpoint
 * re-parents a page, and trashing a page lifts its children to its parent.
 */

export interface MockPage {
	id: string;
	type: string;
	title: string;
	parent: string | null;
	version: number;
	lastEditor: string;
	body: string;
	labels: Set<string>;
	attachments: { id: string; type: "attachment"; title: string; metadata: { comment: string } }[];
	trashed: boolean;
}

export interface MockRequest {
	method: string;
	path: string;
	query: URLSearchParams;
	headers: Record<string, string>;
	body: any;
}

interface Reply {
	status: number;
	json?: unknown;
	/** Raw body, for replies that are not JSON. */
	text?: string;
	headers?: Record<string, string>;
}

export const PARENT_ID = "100";
const SPACE_KEY = "DOCS";
const SERVICE_ACCOUNT = "publisher";

export class MockDataCenter {
	readonly pages = new Map<string, MockPage>();
	requests: MockRequest[] = [];
	/** Return a reply to replace the modelled one, or undefined to let it run. */
	intercept: ((request: MockRequest) => Reply | undefined) | undefined;
	/** The server this plugin is used with does not. */
	usesAncestorsOnCreate = false;
	/** Where a new page starts when the server does not use them. Null is the top of the space. */
	newPageParent: string | null = PARENT_ID;
	private nextId = 1000;

	constructor() {
		this.addPage({ id: PARENT_ID, title: "Home", parent: null });
	}

	private newId(): string {
		do this.nextId++;
		while (this.pages.has(String(this.nextId)));
		return String(this.nextId);
	}

	addPage(page: Partial<MockPage> & { title: string }): MockPage {
		const full: MockPage = {
			id: page.id ?? this.newId(),
			type: "page",
			parent: PARENT_ID,
			version: 1,
			lastEditor: SERVICE_ACCOUNT,
			body: "",
			labels: new Set(),
			attachments: [],
			trashed: false,
			...page,
		};
		this.pages.set(full.id, full);
		return full;
	}

	/** The live page with this title. Fails the test when there is none. */
	page(title: string): MockPage {
		const found = this.live().find((p) => p.title === title);
		if (!found) throw new Error(`No live page "${title}". Pages: ${this.titles().join(", ")}`);
		return found;
	}

	live(): MockPage[] {
		return [...this.pages.values()].filter((p) => !p.trashed);
	}

	/** Titles of every live page, sorted. */
	titles(): string[] {
		return this.live()
			.map((p) => p.title)
			.sort();
	}

	/** Delete a page. Its children go up to its parent. */
	trash(page: MockPage): void {
		page.trashed = true;
		for (const child of this.pages.values()) if (child.parent === page.id) child.parent = page.parent;
	}

	trashedTitles(): string[] {
		return [...this.pages.values()].filter((p) => p.trashed).map((p) => p.title);
	}

	/** Titles from the root down to this page. */
	breadcrumb(title: string): string[] {
		const out: string[] = [];
		for (let p: MockPage | undefined = this.page(title); p; p = p.parent ? this.pages.get(p.parent) : undefined) {
			out.unshift(p.title);
		}
		return out;
	}

	/** How many times a page's content was written since `requests` was last cleared. */
	bodyWrites(pageId: string): number {
		return this.requests.filter((r) => r.method === "PUT" && r.path === `/api/content/${pageId}`).length;
	}

	readonly transport = async (raw: {
		url: string;
		method: string;
		headers?: Record<string, string>;
		body?: unknown;
	}) => {
		const url = new URL(raw.url);
		const request: MockRequest = {
			method: raw.method,
			path: url.pathname.replace(/^\/rest/, ""),
			query: url.searchParams,
			headers: raw.headers ?? {},
			body: typeof raw.body === "string" ? JSON.parse(raw.body) : raw.body,
		};
		this.requests.push(request);
		await new Promise((resolve) => setImmediate(resolve));
		const reply = this.intercept?.(request) ?? this.handle(request);
		const text = reply.text ?? (reply.json === undefined ? "" : JSON.stringify(reply.json));
		return {
			status: reply.status,
			headers: reply.headers ?? {},
			text,
			get json() {
				return JSON.parse(text);
			},
		};
	};

	private handle({ method, path, query, body }: MockRequest): Reply {
		if (path === "/api/user/current") return { status: 200, json: { username: SERVICE_ACCOUNT } };
		if (path === "/api/content" && method === "GET") {
			// The server allows it, and gives the pages of every space.
			if (!query.has("spaceKey")) return failure(500, "Unmodelled request: a title in all spaces");
			const found = this.withTitle(query.get("title"), query.get("type"));
			return { status: 200, json: { results: found.map((page) => this.expanded(page, query.get("expand") ?? "")) } };
		}
		if (path === "/api/content" && method === "POST") {
			if (body.space?.key !== SPACE_KEY) return failure(400, "A space is required");
			if (this.titleTaken(body.title, body.type)) return failure(400, "A page with this title already exists");
			const page = this.addPage({ type: body.type, title: body.title, body: body.body?.storage?.value ?? "" });
			page.parent = (this.usesAncestorsOnCreate && body.ancestors?.at(-1)?.id) || this.newPageParent;
			return { status: 200, json: this.describe(page) };
		}

		const match = path.match(/^\/api\/content\/([^/]+)(\/.*)?$/);
		if (!match) return failure(500, `Unmodelled request: ${method} ${path}`);
		const page = this.pages.get(match[1]);
		if (!page || page.trashed) return failure(404, `No content found with id: ContentId{id=${match[1]}}`);
		return this.handlePage(page, match[2] ?? "", method, query, body);
	}

	private handlePage(page: MockPage, rest: string, method: string, query: URLSearchParams, body: any): Reply {
		if (rest === "" && method === "GET") {
			return { status: 200, json: this.expanded(page, query.get("expand") ?? "space,version") };
		}
		if (rest === "" && method === "PUT") {
			if (body.version?.number !== page.version + 1) return failure(409, "Version must be incremented on update");
			if (this.titleTaken(body.title, page.type, page.id)) return failure(400, "A page with this title already exists");
			page.version++;
			page.lastEditor = SERVICE_ACCOUNT;
			page.title = body.title;
			page.body = body.body?.storage?.value ?? page.body;
			return { status: 200, json: this.describe(page) };
		}
		if (rest === "" && method === "DELETE") {
			this.trash(page);
			return { status: 204 };
		}

		const move = rest.match(/^\/move\/append\/([^/]+)$/);
		if (move && method === "PUT") {
			if (move[1] === page.id || this.ancestorsOf(move[1]).includes(page.id)) {
				return failure(400, "A page cannot be moved below itself");
			}
			page.parent = move[1];
			return { status: 200, json: { pageId: page.id } };
		}

		if (rest === "/label") {
			if (method === "POST") for (const label of body) page.labels.add(label.name);
			if (method === "DELETE") page.labels.delete(query.get("name") ?? "");
			if (method === "DELETE") return { status: 204 };
			const results = [...page.labels].map((name) => ({ prefix: "global", name, label: name }));
			return { status: 200, json: { results } };
		}

		if (rest === "/child/attachment") {
			if (method === "GET") {
				const name = query.get("filename");
				return { status: 200, json: { results: page.attachments.filter((a) => !name || a.title === name) } };
			}
			if (method !== "POST") return failure(405, "Method Not Allowed");
			const { title, comment } = readUpload(body);
			if (page.attachments.some((a) => a.title === title)) {
				return failure(400, `Cannot add a new attachment with same file name as an existing attachment: ${title}`);
			}
			const attachment = { id: `att${++this.nextId}`, type: "attachment" as const, title, metadata: { comment } };
			page.attachments.push(attachment);
			return { status: 200, json: { results: [attachment] } };
		}
		const replaced = rest.match(/^\/child\/attachment\/([^/]+)\/data$/);
		if (replaced && method === "POST") {
			const attachment = page.attachments.find(({ id }) => id === replaced[1]);
			if (!attachment) return failure(404, "Attachment not found");
			attachment.metadata = { comment: readUpload(body).comment };
			return { status: 200, json: attachment };
		}
		return failure(500, `Unmodelled request: ${method} ${rest} on page ${page.id}`);
	}

	private withTitle(title: string | null, type: string | null): MockPage[] {
		return this.live().filter((p) => p.title.toLowerCase() === title?.toLowerCase() && p.type === type);
	}

	private titleTaken(title: string, type: string, exceptId?: string): boolean {
		return this.withTitle(title, type).some(({ id }) => id !== exceptId);
	}

	/** Ids, root first. */
	private ancestorsOf(pageId: string): string[] {
		const parent = this.pages.get(pageId)?.parent;
		return parent ? [...this.ancestorsOf(parent), parent] : [];
	}

	/** A page with only those parts that the request names. */
	private expanded(page: MockPage, expand: string) {
		const asked = expand.split(",").map((part) => part.split(".")[0]);
		return Object.fromEntries(
			Object.entries(this.describe(page)).filter(([part]) => ["id", "type", "title", ...asked].includes(part)),
		);
	}

	private describe(page: MockPage) {
		return {
			id: page.id,
			type: page.type,
			title: page.title,
			space: { key: SPACE_KEY },
			version: { number: page.version, by: { username: page.lastEditor } },
			ancestors: this.ancestorsOf(page.id).map((id) => ({ id })),
			body: { storage: { value: page.body, representation: "storage" } },
		};
	}
}

function readUpload(body: ArrayBuffer): { title: string; comment: string } {
	const form = Buffer.from(body).toString("utf8");
	return {
		title: form.match(/name="file"; filename="([^"]+)"/)?.[1] ?? "unnamed",
		comment: form.match(/name="comment"[^\r\n]*\r\n(?:[^\r\n]+\r\n)*\r\n([^\r\n]*)/)?.[1] ?? "",
	};
}

/** Confluence's own JSON error shape. */
export function failure(status: number, message: string): Reply {
	return { status, json: { statusCode: status, message } };
}

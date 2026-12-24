import { test } from "node:test";
import assert from "node:assert/strict";

import { LinkResolver, type VaultLinks } from "../src/linkResolver";
import type { LinkDestination } from "../src/linkSyntax";
import { PublishIndex } from "../src/publishIndex";
import { DEFAULT_SETTINGS, type ObsidianPluginSettings } from "../src/settings";

const PUBLISHED = [
	"Docs/index.md",
	"Docs/radar/index.md",
	"Docs/radar/Overview.md",
	"Docs/radar/Antenna.md",
	"Docs/lidar/index.md",
	"Docs/lidar/Overview.md",
];
const HELD_BACK = ["Docs/_drafts/index.md", "Docs/_drafts/Antenna.md", "Docs/_drafts/Overview.md"];
const OTHER = [
	"Docs/_drafts/costs.xlsx",
	"Docs/radar/run.py",
	"Docs/lidar/run.py",
	"Docs/radar/photo.png",
	"Elsewhere/note.md",
];

/** Links written in Docs/radar/Antenna.md. Obsidian opens the first file whose path ends in the target. */
function linksWith(settings: Partial<ObsidianPluginSettings> = {}, parentTitle?: string, published = PUBLISHED) {
	const all = [...HELD_BACK, ...published, ...OTHER];
	const vault: VaultLinks = {
		targetOf: (link) => all.find((path) => `/${path}`.endsWith(`/${link}`) || `/${path}`.endsWith(`/${link}.md`)),
		kindOf: (path) => {
			if (all.includes(path)) return "file";
			return path === "" || all.some((file) => file.startsWith(`${path}/`)) ? "folder" : undefined;
		},
		isExcluded: (path) => HELD_BACK.includes(path),
		headingsOf: (path) => (path.endsWith("Antenna.md") ? ["Gain"] : undefined),
	};
	const merged = { ...DEFAULT_SETTINGS, folderToPublish: "Docs", ...settings };
	const notes = published.map((path) => ({ path, frontmatter: undefined, body: "" }));
	const index = new PublishIndex(notes, merged, parentTitle);
	return { links: new LinkResolver("Docs/radar/Antenna.md", index, vault, merged), index };
}

/** "page Title", "text", … with the problem, if any, in brackets. */
function shown(destination: LinkDestination): string {
	const where = {
		page: (d: LinkDestination) => ` ${(d as { title: string }).title.replace(/ \([0-9a-f]{6}\)$/, " (#)")}`,
		attachment: (d: LinkDestination) => ` ${(d as { filename: string }).filename}`,
		text: () => "",
	}[destination.kind](destination);
	return `${destination.kind}${where}${destination.problem ? ` [${destination.problem.kind}]` : ""}`;
}

test("a relative path means that file, and is never ambiguous", () => {
	const { links } = linksWith();
	assert.equal(shown(links.relativeLink("Overview.md")), "page Overview (#)");
	assert.deepEqual(links.relativeLink("../lidar/Overview.md"), {
		kind: "page",
		title: linksWith().index.titleOf("Docs/lidar/Overview.md"),
		headings: undefined,
		problem: undefined,
	});
	assert.equal(shown(links.relativeLink("../lidar/index.md")), "page lidar");
	assert.equal(shown(links.relativeLink("../lidar/index")), "page lidar", "Obsidian lets the extension go");
	assert.equal(shown(links.relativeLink("../index.md")), "page index");
});

test("a path to a note that is held back says so, and goes nowhere else", () => {
	const { links } = linksWith();
	for (const target of ["../_drafts/index.md", "../_drafts/Overview.md", "../_drafts/Antenna.md"]) {
		assert.equal(shown(links.relativeLink(target)), "text [target-excluded]", target);
	}
	assert.equal(shown(links.relativeLink("../../Elsewhere/note.md")), "text [target-not-published]");
});

test("a path that leads nowhere is not sent to another folder's index", () => {
	const { links } = linksWith();
	assert.equal(shown(links.relativeLink("../gone/index.md")), "text [target-not-in-vault]");
	assert.equal(shown(links.wikilink("gone/README")), "text [target-not-in-vault]");
	assert.equal(shown(links.relativeLink("data.xyz")), "text [target-not-in-vault]");
	assert.equal(shown(links.relativeLink("gone")), "text [target-not-in-vault]");
});

test("an out-of-date path still finds the one published note of that name", () => {
	const { links } = linksWith();
	assert.equal(shown(links.relativeLink("../old/Antenna.md")), "page Antenna [ambiguous-stem-resolved]");
	assert.equal(shown(links.wikilink("_drafts/Antenna")), "page Antenna [ambiguous-stem-resolved]");
});

test("a bare name goes to the published note rather than the draft Obsidian would open", () => {
	const { links } = linksWith();
	assert.deepEqual(links.wikilink("Antenna"), {
		kind: "page",
		title: "Antenna",
		headings: ["Gain"],
		problem: { kind: "ambiguous-stem-resolved", detail: "Docs/radar/Antenna.md" },
	});
});

test("a name that several published notes share is only followed where Obsidian leads", () => {
	const { links } = linksWith();
	// Obsidian opens the draft, so nothing says which of the two is meant.
	assert.deepEqual(links.wikilink("Overview"), {
		kind: "text",
		problem: { kind: "ambiguous-stem-unresolved", detail: "Docs/lidar/Overview.md, Docs/radar/Overview.md" },
	});
	assert.equal(shown(links.wikilink("lidar/Overview")), "page Overview (#)", "a path settles it");

	const both = linksWith({}, undefined, [...PUBLISHED, "Docs/_drafts/Overview.md"]);
	assert.equal(shown(both.links.wikilink("Overview")), "page Overview (#) [ambiguous-stem-unresolved]");
});

test("a folder link goes to the folder's page", () => {
	const { links } = linksWith();
	assert.equal(shown(links.relativeLink("../lidar/")), "page lidar");
	assert.equal(shown(links.relativeLink("../lidar")), "page lidar");
	assert.equal(shown(links.relativeLink("../_drafts/")), "text [folder-not-published]");
	assert.equal(shown(links.relativeLink("../../Elsewhere/")), "text [folder-not-published]");
	assert.equal(shown(links.relativeLink("../")), "text [folder-not-published]", "the root has no page of its own");

	const promoted = linksWith({ publishRootLanding: true }, "Home").links;
	assert.equal(shown(promoted.relativeLink("../")), "page Home");
	assert.equal(shown(promoted.relativeLink("../index.md")), "page Home");
});

test("a link to a file follows the setting, however it is written", () => {
	const follow = (attachLinkedFiles: boolean) => {
		const { links } = linksWith({ attachLinkedFiles });
		return [links.relativeLink("run.py"), links.wikilink("radar/run.py"), links.relativeLink("photo.png")].map(shown);
	};
	const dropped = "text [asset-link-dropped]";
	assert.deepEqual(follow(false), [dropped, dropped, dropped]);
	assert.deepEqual(follow(true), ["attachment run.py", "attachment run.py", "attachment photo.png"]);
	assert.equal(shown(linksWith().links.relativeLink("gone.py")), "text [target-not-in-vault]");
});

test("each attached file is listed once, and two of the same name are told apart", () => {
	const { links } = linksWith({ attachLinkedFiles: true });
	const written = ["run.py", "../lidar/run.py", "../radar/run.py", "../lidar/run.py"].map((path) =>
		shown(links.relativeLink(path)),
	);
	assert.deepEqual(written.slice(2), written.slice(0, 2), "the same names each time");
	assert.equal(links.attachments.length, 2);
	assert.deepEqual(links.attachments[0], { vaultPath: "Docs/radar/run.py", filename: "run.py" });
	assert.match(links.attachments[1].filename, /^[0-9a-f]{6}-run\.py$/);
});

test("an absolute path starts at the publish folder, then at the vault root", () => {
	const { links } = linksWith();
	assert.equal(shown(links.relativeLink("/lidar/index.md")), "page lidar");
	assert.equal(shown(links.relativeLink("/Docs/lidar/index")), "page lidar");
	assert.equal(shown(links.relativeLink("/gone.md")), "text [absolute-link-unresolved]");
});

test("an image is looked up from the page, then the way Obsidian does", () => {
	const { links } = linksWith();
	assert.equal(links.image("photo.png"), "Docs/radar/photo.png");
	assert.equal(links.image("../radar/photo.png"), "Docs/radar/photo.png");
	assert.equal(links.image("radar/photo.png"), "Docs/radar/photo.png");
	assert.equal(links.image("gone.png"), undefined);
});

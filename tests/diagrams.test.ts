/** Mermaid diagrams, from the note to the page. There is no DOM here, so none can be drawn. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { sizeSvg } from "../src/mermaidSvg";
import { publishedPaths, startPlugin } from "./support/pluginHarness";
import { setMermaid, shown } from "./support/obsidianStub";

const note = (source: string) => `Text\n\n\`\`\`mermaid\n${source}\n\`\`\``;

/** A Mermaid that Obsidian has set up, and that cannot read a source with "broken" in it. */
function installMermaid() {
	const mermaid = {
		settings: { theme: "obsidian", themeVariables: { fontFamily: "mono", lineColor: "computed" } } as object,
		/** The settings that each diagram was drawn with. */
		drawnWith: [] as object[],
		mermaidAPI: { getSiteConfig: () => mermaid.settings },
		initialize: (settings: object) => void (mermaid.settings = settings),
		render: async (_id: string, source: string) => {
			mermaid.drawnWith.push(mermaid.settings);
			await new Promise((resolve) => setImmediate(resolve));
			if (source.includes("broken")) throw new Error("Parse error on line 1");
			return { svg: `<svg viewBox="0 0 10 10"></svg>` };
		},
	};
	setMermaid(mermaid);
	return mermaid;
}

test("a diagram that cannot be drawn is shown as its source, and reported", async () => {
	installMermaid();
	const harness = await startPlugin({ "Docs/a.md": note("broken") });
	const { failedFiles, diagnostics } = await harness.publish();
	assert.deepEqual(failedFiles, []);
	assert.deepEqual(
		diagnostics?.map(({ kind, sourcePath, subject, detail }) => [kind, sourcePath, subject, detail]),
		[["diagram-not-drawn", "Docs/a.md", "broken", "Parse error on line 1"]],
	);
	assert.match(harness.dc.page("a").body, /<ac:plain-text-body><!\[CDATA\[broken\]\]>/);
});

test("a page is tried again only when the fault is not in the diagram", async () => {
	installMermaid();
	const harness = await startPlugin({ "Docs/a.md": note("broken"), "Docs/b.md": note("flowchart") });
	await harness.publish();
	assert.deepEqual(publishedPaths(await harness.publish()), ["Docs/b.md"]);
});

test("Obsidian's own Mermaid settings are back after a publish", async () => {
	const mermaid = installMermaid();
	const harness = await startPlugin({
		"Docs/a.md": note("one"),
		"Docs/b.md": note("two"),
		"Docs/c.md": note("broken"),
	});
	await harness.publish();
	assert.equal(mermaid.drawnWith.length, 3);
	for (const settings of mermaid.drawnWith) assert.partialDeepStrictEqual(settings, { theme: "default" });
	assert.deepEqual(mermaid.settings, { theme: "obsidian", themeVariables: { fontFamily: "mono" } });
});

test("the command to clear the cache removes the kept diagrams and nothing else", async () => {
	const harness = await startPlugin({});
	await harness.run("clear-diagram-cache");
	assert.match(shown.notices.at(-1) ?? "", /^Removed 0 diagram/);
	for (const file of ["mermaid-cache/a.png", "mermaid-cache/b.png", "data.json"]) {
		harness.pluginFiles.add(`plugin/${file}`);
	}
	await harness.run("clear-diagram-cache");
	assert.deepEqual([...harness.pluginFiles], ["plugin/data.json"]);
	assert.match(shown.notices.at(-1) ?? "", /^Removed 2 diagram/);
});

test("an SVG gets its size in pixels on its own tag only", () => {
	const { svg, width, height } = sizeSvg(
		`<svg width="100%" style="max-width: 50px;" viewBox="0 0 50.5 20"><rect width="5" height="5"/></svg>`,
		2,
	);
	assert.deepEqual([width, height], [101, 40]);
	assert.match(svg, /<svg viewBox="0 0 50\.5 20" width="101" height="40"><rect width="5" height="5"\/>/);
	assert.equal(sizeSvg("<svg></svg>", 1).width, 800);
});

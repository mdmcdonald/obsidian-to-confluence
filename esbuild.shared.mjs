/** How the TypeScript under tests/ is bundled for Node. `obsidian` only exists inside the app, so a stub takes its place. */
export const testBuild = {
	bundle: true,
	platform: "node",
	format: "cjs",
	target: "node18",
	alias: { obsidian: "./tests/support/obsidianStub.ts" },
	external: ["electron"],
	sourcemap: "inline",
	logLevel: "warning",
};

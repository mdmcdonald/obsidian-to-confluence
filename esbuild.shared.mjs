/** What the plugin's bundle and that of the tests have in common. */

/**
 * The library brings in Atlassian's client for feature flags, to ask it for one value. Nobody sets the
 * client up here, so the answer is always the value to fall back on. This gives that answer without
 * the client, which holds the addresses of Atlassian's flag services.
 */
const withoutFeatureFlags = {
	name: "without-feature-flags",
	setup(build) {
		build.onResolve({ filter: /^@atlaskit\/feature-gate-js-client$/ }, ({ path }) => ({
			path,
			namespace: "without-feature-flags",
		}));
		build.onLoad({ filter: /./, namespace: "without-feature-flags" }, () => ({
			contents: "export default { getExperimentValue: (_experiment, _parameter, fallback) => fallback };",
		}));
	},
};

export const plugins = [withoutFeatureFlags];

/** How the TypeScript under tests/ is bundled for Node. `obsidian` only exists inside the app, so a stub takes its place. */
export const testBuild = {
	bundle: true,
	platform: "node",
	format: "cjs",
	target: "node18",
	plugins,
	alias: { obsidian: "./tests/support/obsidianStub.ts" },
	external: ["electron"],
	sourcemap: "inline",
	logLevel: "warning",
};

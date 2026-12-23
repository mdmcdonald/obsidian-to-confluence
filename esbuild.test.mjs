// Bundles the TypeScript test files to CommonJS so Node's built-in test runner
// (`node --test`) can execute them without any extra test-framework dependency.
// `obsidian` only exists inside the app, so it is replaced by a stub; the modules
// most tests cover do not import it at all.
import esbuild from "esbuild";
import { readdirSync, rmSync } from "node:fs";

const entryPoints = readdirSync("tests")
	.filter((f) => f.endsWith(".test.ts"))
	.map((f) => `tests/${f}`);

// A bundle whose source test was deleted would otherwise keep running.
rmSync("dist-tests", { recursive: true, force: true });

await esbuild.build({
	entryPoints,
	bundle: true,
	platform: "node",
	format: "cjs",
	target: "node18",
	outdir: "dist-tests",
	outExtension: { ".js": ".cjs" },
	alias: { obsidian: "./tests/support/obsidianStub.ts" },
	external: ["electron"],
	sourcemap: "inline",
	logLevel: "warning",
});

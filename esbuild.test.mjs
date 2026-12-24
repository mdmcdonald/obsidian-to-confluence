// Bundles the TypeScript test files to CommonJS so Node's built-in test runner
// (`node --test`) can execute them without any extra test-framework dependency.
import esbuild from "esbuild";
import { readdirSync, rmSync } from "node:fs";
import { testBuild } from "./esbuild.shared.mjs";

const entryPoints = readdirSync("tests")
	.filter((f) => f.endsWith(".test.ts"))
	.map((f) => `tests/${f}`);

// A bundle whose source test was deleted would otherwise keep running.
rmSync("dist-tests", { recursive: true, force: true });

await esbuild.build({ ...testBuild, entryPoints, outdir: "dist-tests", outExtension: { ".js": ".cjs" } });

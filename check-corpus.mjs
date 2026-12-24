// npm run check:corpus -- <folder> [options]. See tests/corpus/check.ts.
import esbuild from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testBuild } from "./esbuild.shared.mjs";

const folder = mkdtempSync(join(tmpdir(), "check-corpus-"));
try {
	const outfile = join(folder, "check.cjs");
	await esbuild.build({ ...testBuild, entryPoints: ["tests/corpus/check.ts"], outfile });
	const { status } = spawnSync(process.execPath, [outfile, ...process.argv.slice(2)], { stdio: "inherit" });
	process.exitCode = status ?? 1;
} finally {
	rmSync(folder, { recursive: true, force: true });
}

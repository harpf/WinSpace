// Bundles the extension. --production: minified. --tests: also bundles the integration tests.
import { copyFile, mkdir, rm } from "node:fs/promises";
import { build } from "esbuild";

const production = process.argv.includes("--production");
const common = {
  bundle: true, platform: "node", format: "cjs", target: "node20", external: ["vscode"],
  minify: production, sourcemap: !production, logLevel: "warning",
};
await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
await build({ ...common, entryPoints: ["src/vscode/extension.ts"], outfile: "dist/extension.cjs" });
await copyFile("../schema/winspace.schema.json", "dist/winspace.schema.json");
if (process.argv.includes("--tests")) {
  await build({ ...common, entryPoints: ["test/integration/index.ts"], outfile: "dist/test/index.cjs" });
}

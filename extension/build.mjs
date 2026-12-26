// Bundles the extension. --production: minified. --tests: also bundles the integration tests.
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { profileSchema } from "./src/core/profileSchema.ts";

const production = process.argv.includes("--production");
const common = {
  bundle: true, platform: "node", format: "cjs", target: "node20", external: ["vscode"],
  minify: production, sourcemap: !production, logLevel: "warning",
};
await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
await build({ ...common, entryPoints: ["src/vscode/extension.ts"], outfile: "dist/extension.cjs" });
await build({ ...common, platform: "browser", format: "iife", external: [], entryPoints: ["src/webview/form.ts"], outfile: "dist/form.js" });
await copyFile("src/webview/form.css", "dist/form.css");
await copyFile("../schema/winspace.schema.json", "dist/winspace.schema.json");
const schema = JSON.parse(await readFile("../schema/winspace.schema.json", "utf8"));
await writeFile("dist/winspace-profile.schema.json", JSON.stringify(profileSchema(schema, { removals: true }), null, 2));
if (process.argv.includes("--tests")) {
  await build({ ...common, entryPoints: ["test/integration/index.ts"], outfile: "dist/test/index.cjs" });
}

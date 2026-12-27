// Bundles the extension and the command line. --production: minified. --tests: also bundles the integration tests.
import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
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
// The command line is a folder of its own that needs only Node
const { version } = JSON.parse(await readFile("package.json", "utf8"));
await build({ ...common, external: [], sourcemap: false, entryPoints: ["src/cli/index.ts"], outfile: "dist/cli/winspace.cjs", define: { "import.meta.dirname": "__dirname", WINSPACE_VERSION: JSON.stringify(version) } });
await writeFile("dist/cli/winspace.cmd", "@node \"%~dp0winspace.cjs\" %*\r\n");
await cp("scripts", "dist/cli/scripts", { recursive: true });
await copyFile("../LICENSE", "dist/cli/LICENSE");
if (process.argv.includes("--tests")) {
  await build({ ...common, entryPoints: ["test/integration/index.ts"], outfile: "dist/test/index.cjs" });
}

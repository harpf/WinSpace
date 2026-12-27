// Starts VS Code with the extension. VSCODE_VERSION: "stable" or a version, VSCODE_PATH: own copy.
import { cp, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";

const root = path.resolve(import.meta.dirname, "../..");
// realpath: the runners have a short name such as RUNNER~1 in TEMP
const tmp = await realpath(await mkdtemp(path.join(tmpdir(), "ws-")));
const [profile, project, spaces] = [path.join(tmp, "profile"), path.join(tmp, "my project"), path.join(tmp, "root")];
try {
  // A copy, because the extension writes winspace.lock
  await cp(path.join(root, "test/integration/project"), project, { recursive: true });
  await mkdir(path.join(profile, "User"), { recursive: true });
  await writeFile(path.join(profile, "User", "settings.json"), JSON.stringify({ "winspace.root": spaces, "security.allowedUNCHosts": ["localhost"] }));
  const empty = path.join(tmp, "new-module");
  await mkdir(empty);
  for (const folder of [project, empty]) {
    await runTests({
      ...(process.env.VSCODE_PATH ? { vscodeExecutablePath: process.env.VSCODE_PATH } : { version: process.env.VSCODE_VERSION ?? "stable" }),
      extensionDevelopmentPath: root,
      extensionTestsPath: path.join(root, "dist/test/index.cjs"),
      launchArgs: [folder, "--disable-workspace-trust", "--disable-extensions", `--user-data-dir=${profile}`],
    });
    // The window is closed now. Its space must be gone or wait in "trash".
    const left = await readdir(path.join(spaces, "spaces")).catch(() => []);
    if (left.length > 0) throw new Error(`Left behind after closing: ${left.join(", ")}`);
  }
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await rm(tmp, { recursive: true, force: true, maxRetries: 10 }).catch(() => undefined);
}

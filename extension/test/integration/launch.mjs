// Starts VS Code with the extension. VSCODE_VERSION: "stable" or a version, VSCODE_PATH: own copy.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";

const root = path.resolve(import.meta.dirname, "../..");
const profile = await mkdtemp(path.join(tmpdir(), "ws-"));
try {
  await runTests({
    ...(process.env.VSCODE_PATH ? { vscodeExecutablePath: process.env.VSCODE_PATH } : { version: process.env.VSCODE_VERSION ?? "stable" }),
    extensionDevelopmentPath: root,
    extensionTestsPath: path.join(root, "dist/test/index.cjs"),
    launchArgs: [path.join(root, "test/integration/project"), "--disable-workspace-trust", "--disable-extensions", `--user-data-dir=${profile}`],
  });
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 10 }).catch(() => undefined);
}

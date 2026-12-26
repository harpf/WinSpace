import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { hashFolder } from "../../src/core/folderModules.ts";
import { HttpClient } from "../../src/core/http.ts";
import { runPester } from "../../src/core/pester.ts";

const scripts = path.resolve(import.meta.dirname, "../../scripts");

/** The share C$ needs admin rights, which only the servers of the CI have for sure. */
const skip = process.platform !== "win32" || process.env.CI === undefined;

for (const version of ["5.1", "7.6.11"]) {
  it(`modules from a relative path, an absolute path and a share work in PowerShell ${version}`, { skip }, async () => {
    const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
    try {
      const project = path.join(tmp, "project");
      await fs.mkdir(project);
      for (const name of ["Relative", "Absolute", "Shared"]) {
        await fs.mkdir(path.join(tmp, name));
        await fs.writeFile(path.join(tmp, name, `${name}.psd1`), `@{ RootModule = '${name}.psm1'; ModuleVersion = '1.2.0'; GUID = '${crypto.randomUUID()}'; FunctionsToExport = 'Get-${name}' }`);
        await fs.writeFile(path.join(tmp, name, `${name}.psm1`), `function Get-${name} { '${name}' }`);
        await fs.writeFile(path.join(tmp, name, "locked.txt"), "x");
        await fs.chmod(path.join(tmp, name, "locked.txt"), 0o444);
      }
      const share = path.join(tmp, "Shared").replace(/^([A-Za-z]):/, "\\\\localhost\\$1$$");
      const before = await hashFolder(path.join(tmp, "Shared"));
      await fs.writeFile(path.join(project, "winspace.yaml"), `version: 1
name: x
tools:
  powershell: ["5.1", "7.6.11"]
powershell:
  dependencies:
    Pester: "6.3.0"
    Relative: { version: "1.2.0", path: ..\\Relative }
    Absolute: { version: "1.2.0", path: ${JSON.stringify(path.join(tmp, "Absolute"))} }
    Shared: { version: "1.2.0", path: ${JSON.stringify(share)} }
`);
      const file = path.join(project, "A.Tests.ps1");
      await fs.writeFile(file, `Describe 'A' { It 'loads <_> from the space' -TestCases 'Relative', 'Absolute', 'Shared' {
  & "Get-$_" | Should -Be $_
  (Get-Module $_).ModuleBase | Should -BeLike "$env:WINSPACE*"
} }`);
      let output = "";
      const report = await runPester({ project, profile: "", root: path.join(tmp, "root"), scripts, http: new HttpClient(), readRules: () => Promise.resolve({}), log: console.log, version, files: [file] },
        { signal: new AbortController().signal, onOutput: (t) => (output += t), onStep: () => undefined });
      assert.deepEqual([report.errors, report.tests.map((t) => t.result)], [[], ["passed", "passed", "passed"]], JSON.stringify(report) + output);
      assert.equal(await hashFolder(path.join(tmp, "Shared")), before);
      // Read-only files of the source do not keep the space alive
      assert.deepEqual(await fs.readdir(path.join(tmp, "root", "spaces")), []);
      const lock = JSON.parse(await fs.readFile(path.join(project, "winspace.lock"), "utf8")) as { powershellModules: Record<string, unknown> };
      assert.deepEqual(lock.powershellModules.Shared, { version: "1.2.0", path: share, sha256: before });
    } finally {
      await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
    }
  });
}

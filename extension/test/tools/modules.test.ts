import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { parseConfig } from "../../src/core/config.ts";
import { HttpClient } from "../../src/core/http.ts";
import { emptyLock } from "../../src/core/lock.ts";
import { installModules } from "../../src/core/modules.ts";
import { enterSpaceArguments, powerShellSetup, resolvePowerShell, shellsOf } from "../../src/core/powershell.ts";
import { run } from "../../src/core/processes.ts";
import { createSpace } from "../../src/core/space.ts";
import { Store } from "../../src/core/store.ts";

const scripts = path.resolve(import.meta.dirname, "../../scripts");

/** The whole way with the real sources: PowerShell from GitHub, modules from the Gallery. */
it("5.1 and 7 load a module with dependencies from the PowerShell Gallery", { skip: process.platform !== "win32" }, async () => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws-")));
  const project = path.join(tmp, "project");
  const http = new HttpClient();
  const time = async <T>(what: string, f: () => Promise<T>): Promise<T> => {
    const start = performance.now();
    const value = await f();
    console.log(`::notice title=${process.env.ImageOS ?? ""} ${what}::${Math.round(performance.now() - start)} ms`);
    return value;
  };
  try {
    await fs.mkdir(path.join(project, "App"), { recursive: true });
    await fs.writeFile(path.join(project, "App", "App.psd1"), `@{ RootModule = 'App.psm1'; ModuleVersion = '0.1.0'; GUID = '${crypto.randomUUID()}'; FunctionsToExport = '*'
      RequiredModules = @(@{ ModuleName = 'PowerShellGet'; ModuleVersion = '2.2.5' }) }`);
    await fs.writeFile(path.join(project, "App", "App.psm1"), "function Get-App { \"$((Get-Module PowerShellGet).Version) $((Get-Module PackageManagement).ModuleBase)\" }");
    const { config } = parseConfig("version: 1\nname: x\ntools:\n  powershell: [\"5.1\", \"7.6.11\"]\npowershell:\n  module: App/App.psd1\n  dependencies:\n    Pester: \"6.3.0\"\n");
    assert.ok(config);

    const archive = await new Store(path.join(tmp, "root"), http).get(await resolvePowerShell("7.6.11", http));
    const space = await time("create space", () => createSpace(path.join(tmp, "root"), { kind: "session", project, tools: [powerShellSetup(archive.file)], env: {} }));
    const shells = await shellsOf(space, config.tools.powershell);
    const entries = await time("load modules", () => installModules({ space, config, shells, scripts, http, rules: {}, lock: emptyLock(), log: console.log }));
    assert.deepEqual([entries.Pester?.version, entries.PowerShellGet?.version], ["6.3.0", "2.2.5"]);
    assert.ok(entries.PackageManagement, "dependency of a dependency is missing");

    for (const shell of shells) {
      let output = "";
      const command = "$ErrorActionPreference = 'Stop'; Get-App; Import-Module Pester; (Get-Module Pester).ModuleBase; $PSVersionTable.PSVersion.ToString(); (Get-Module -ListAvailable Pester).Version -join ','";
      const args = enterSpaceArguments(space, shell, scripts, { interactive: false, module: path.join(project, "App", "App.psd1") });
      const at = args.indexOf("-File");
      const quoted = args.slice(at + 1).map((a) => (/^-\w+$/.test(a) ? a : `'${a}'`)).join(" ");
      await time(`first command in ${shell.edition}`, () => run(space, { file: shell.file, args: [...args.slice(0, at), "-Command", `. ${quoted}; ${command}`], cwd: project }, { onOutput: (t) => (output += t) }));
      const [app, pester, version, available] = output.trim().split(/\r?\n/);
      assert.equal(app, `2.2.5 ${path.join(space.paths.modules, "PackageManagement")}`, output);
      assert.equal(pester, path.join(space.paths.modules, "Pester"));
      assert.equal(version?.startsWith(shell.version), true, String(version));
      // The runners have other versions of Pester installed
      assert.equal(available, "6.3.0");
    }
    assert.equal(await time("delete space", () => space.dispose()), true);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
  }
});

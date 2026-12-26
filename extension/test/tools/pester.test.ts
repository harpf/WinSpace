import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { describeModules } from "../../src/core/loadedModules.ts";
import { runPester } from "../../src/core/pester.ts";

const scripts = path.resolve(import.meta.dirname, "../../scripts");

const pester = "6.3.0";

for (const version of ["5.1", "7.6.11"]) {
  it(`Pester ${pester} in PowerShell ${version} reports all kinds of results`, { skip: process.platform !== "win32" }, async () => {
    const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
    try {
      const project = path.join(tmp, "project");
      await fs.mkdir(path.join(project, "App"), { recursive: true });
      const write = async (name: string, text: string) => {
        await fs.writeFile(path.join(project, name), text);
        return path.join(project, name);
      };
      await write("winspace.yaml", `version: 1\nname: x\ntools:\n  powershell: ["5.1", "7.6.11"]\npowershell:\n  module: App/App.psm1\n  dependencies:\n    Pester: "${pester}"\n`);
      await write("App/App.psm1", "function Get-App {\n  throw 'from the module'\n}\n");
      const files = [
        await write("A.Tests.ps1", `Describe 'A' {
  It 'passes' { 1 | Should -Be 1 }
  It 'fails' {
    1 | Should -Be 2
  }
  It 'skips' -Skip { }
  Context 'inner' { It 'has a case <n>' -TestCases @{ n = 1 }, @{ n = 2 } { param($n) $n | Should -BeGreaterThan 0 } }
  It 'fails in the new way' {
    'a' | Should-Be 'b'
  }
  It 'calls the module' { Import-Module App; Get-App }
  It 'sees no helpers' { $ErrorActionPreference | Should -Be 'Continue'; Get-Variable SystemModules -ErrorAction SilentlyContinue | Should -Be $null }
}`),
        await write("B.Tests.ps1", "Describe 'B' {\n  BeforeAll { throw 'no setup' }\n  It 'never starts' { 1 | Should -Be 1 }\n}\nDescribe 'C' {\n  AfterAll { throw 'no end' }\n  It 'is fine' { 1 | Should -Be 1 }\n}\n"),
        await write("C.Tests.ps1", "Describe 'broken' {\n"),
      ];
      let output = "";
      const report = await runPester({ project, profile: "", root: path.join(tmp, "root"), scripts, http: new HttpClient(), readRules: () => Promise.resolve({}), log: console.log, version, files },
        { signal: new AbortController().signal, onOutput: (t) => (output += t), onStep: () => undefined });
      const seen = JSON.stringify(report, null, 1) + output;
      const of = (file: number) => report.tests.filter((t) => t.file.toLowerCase() === files[file]?.toLowerCase());
      const kinds = new Map(of(0).map((t) => [t.name, t.result]));
      assert.deepEqual([...kinds], [["A.passes", "passed"], ["A.fails", "failed"], ["A.skips", "skipped"], ["A.inner.has a case 1", "passed"], ["A.inner.has a case 2", "passed"], ["A.fails in the new way", "failed"], ["A.calls the module", "failed"], ["A.sees no helpers", "passed"]]
        .sort((a, b) => [...kinds.keys()].indexOf(a[0] ?? "") - [...kinds.keys()].indexOf(b[0] ?? "")), seen);
      assert.equal(of(0).find((t) => t.name === "A.fails")?.failedAt, 4, seen);
      assert.equal(of(0).find((t) => t.name === "A.fails in the new way")?.failedAt, 9, seen);
      const thrown = of(0).find((t) => t.name === "A.calls the module")?.message ?? "";
      assert.match(thrown, /from the module/, seen);
      assert.ok(thrown.includes(path.join(project, "App", "App.psm1")), seen);
      // A file with an error is never green
      for (const [i, text] of [[1, /no setup/], [1, /no end/], [2, /\}/]] as const) {
        const all = [...of(i).filter((t) => t.result === "failed").map((t) => t.message), ...report.errors.filter((e) => e.file.toLowerCase() === files[i]?.toLowerCase()).map((e) => e.message)].join("\n");
        assert.match(all, text, seen);
      }
      assert.match(output, /passes/);
      assert.deepEqual(report.modules.filter((m) => m.origin === "outside"), [], seen);
      for (const [name, version] of [["App", "0.0"], ["Pester", pester]]) assert.ok(report.modules.some((m) => m.name === name && m.version === version && m.origin === "space"), seen);
      assert.ok(report.modules.some((m) => m.name === "Microsoft.PowerShell.Utility" && m.origin === "system"), seen);
      assert.deepEqual(await fs.readdir(path.join(tmp, "root", "spaces")), []);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
    }
  });
}

for (const version of ["5.1", "7.6.11"]) {
  it(`tests in PowerShell ${version} cannot install modules, but can mock the command`, { skip: process.platform !== "win32" }, async () => {
    const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
    try {
      const project = path.join(tmp, "project");
      await fs.mkdir(path.join(project, "App"), { recursive: true });
      await fs.writeFile(path.join(project, "winspace.yaml"), `version: 1\nname: x\ntools:\n  powershell: ["5.1", "7.6.11"]\npowershell:\n  module: App/App.psm1\n  dependencies:\n    Pester: "${pester}"\n    PowerShellGet: "2.2.5"\n`);
      await fs.writeFile(path.join(project, "App", "App.psm1"), "function Install-Need { Install-Module Need -Force }\n");
      const file = path.join(project, "A.Tests.ps1");
      await fs.writeFile(file, `BeforeAll { Import-Module App; Import-Module PowerShellGet }
Describe 'A' {
  It 'is blocked' { { Install-Module Need } | Should -Throw '*blocked in a space*dependencies*' }
  It 'is blocked in the module' { { Install-Need } | Should -Throw '*blocked in a space*' }
  It 'can be replaced' {
    Mock Install-Module { } -ModuleName App -ParameterFilter { $Name -eq 'Need' }
    Install-Need
    Should -Invoke Install-Module -ModuleName App -Times 1 -Exactly -ParameterFilter { $Force }
  }
  It 'has no Install-SpaceModule' { Get-Command Install-SpaceModule -ErrorAction SilentlyContinue | Should -BeNullOrEmpty }
}`);
      const report = await runPester({ project, profile: "", root: path.join(tmp, "root"), scripts, http: new HttpClient(), readRules: () => Promise.resolve({}), log: console.log, version, files: [file] },
        { signal: new AbortController().signal, onOutput: () => undefined, onStep: () => undefined });
      assert.deepEqual([report.errors, report.tests.length, report.tests.filter((t) => t.result !== "passed")], [[], 4, []]);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
    }
  });
}

for (const version of ["5.1", "7.6.11"]) {
  it(`modules from outside are found in PowerShell ${version}, also after they were removed`, { skip: process.platform !== "win32" }, async () => {
    const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
    try {
      const project = path.join(tmp, "project");
      const [first, second] = [path.join(tmp, "elsewhere", "First.psm1"), path.join(tmp, "elsewhere", "Second", "Second.psm1")];
      await fs.mkdir(path.dirname(second), { recursive: true });
      await fs.mkdir(project);
      await fs.writeFile(first, "function Get-First { 1 }");
      await fs.writeFile(second, "function Get-Second { 2 }");
      await fs.writeFile(path.join(project, "Helpers.psm1"), `\uFEFFImport-Module '${second}'\nfunction Get-Help2 { Get-Second }`);
      await fs.writeFile(path.join(project, "winspace.yaml"), `version: 1\nname: x\ntools:\n  powershell: ["5.1", "7.6.11"]\npowershell:\n  dependencies:\n    Pester: "${pester}"\n`);
      const file = path.join(project, "A.Tests.ps1");
      // 5.1 reads files without this mark as ANSI, and the paths contain an umlaut
      await fs.writeFile(file, `\uFEFFDescribe 'A' {
  BeforeAll { Import-Module '${first}'; Import-Module "$PSScriptRoot/Helpers.psm1" }
  It 'uses them' { Get-First | Should -Be 1; Get-Help2 | Should -Be 2 }
  It 'mocks the commands that WinSpace uses' { Mock Get-Module { throw 'mocked' }; Mock Remove-Module { }; Remove-Module First; Should -Invoke Remove-Module -Times 1 -Exactly }
  It 'works with a module in memory' { New-Module -Name Dyn { function Get-Dyn { 3 } } | Import-Module; Get-Dyn | Should -Be 3; Remove-Module Dyn }
  AfterAll { rmo First; Remove-Module Helpers }
}`);
      let output = "";
      const report = await runPester({ project, profile: "", root: path.join(tmp, "root"), scripts, http: new HttpClient(), readRules: () => Promise.resolve({}), log: console.log, version, files: [file] },
        { signal: new AbortController().signal, onOutput: (t) => (output += t), onStep: () => undefined });
      assert.deepEqual([report.errors, report.tests.map((t) => t.result)], [[], ["passed", "passed", "passed"]], JSON.stringify(report) + output);
      const names = (origin: string) => report.modules.filter((m) => m.origin === origin).map((m) => m.name);
      assert.deepEqual([names("outside"), names("project")], [["First", "Second"], ["Helpers"]], JSON.stringify(report.modules, null, 1));
      console.log(describeModules(report.modules).join("\n"));
    } finally {
      await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
    }
  });
}

import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { runPester } from "../../src/core/pester.ts";
import { enterSpaceArguments } from "../../src/core/powershell.ts";
import { prepareSpace, type Prepared, type PrepareInput } from "../../src/core/prepare.ts";
import { run } from "../../src/core/processes.ts";

/** Real PowerShell 5.1 and 7 with a list under "systemModules". The decoys need admin rights, so this runs only in CI. */
const skip = process.platform !== "win32" || process.env.CI === undefined;
const scripts = path.resolve(import.meta.dirname, "../../scripts");
const programs = process.env.ProgramFiles ?? "";
const DECOY = "WinSpaceDecoy";
const decoys = [path.join(programs, "WindowsPowerShell", "Modules"), path.join(programs, "PowerShell", "Modules"), ...["WindowsPowerShell", "PowerShell"].map((n) => path.join(process.env.USERPROFILE ?? "", "Documents", n, "Modules"))].map((f) => path.join(f, DECOY));

describe("only listed system modules", { skip }, () => {
  let tmp: string, prepared: Prepared, input: PrepareInput;
  const signal = new AbortController().signal;
  before(async () => {
    for (const d of decoys) {
      await fs.mkdir(d, { recursive: true });
      await fs.writeFile(path.join(d, `${DECOY}.psm1`), "function Get-WinSpaceDecoy { 'decoy' }");
    }
    tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
    const project = path.join(tmp, "project");
    await fs.mkdir(path.join(project, "App"), { recursive: true });
    await fs.writeFile(path.join(project, "App", "App.psm1"), "function Get-App { 'app' }");
    await fs.writeFile(path.join(project, "winspace.yaml"), "version: 1\nname: x\ntools:\n  powershell: [\"5.1\", \"7.6.11\"]\npowershell:\n  module: App/App.psm1\n  systemModules: [dism, Microsoft.PowerShell.Archive]\n  dependencies:\n    Pester: \"6.3.0\"\n");
    input = { project, profile: "", root: path.join(tmp, "root"), scripts, http: new HttpClient(), readRules: () => Promise.resolve({}), log: console.log };
    prepared = await prepareSpace(input, { signal, onStep: () => undefined });
  });
  after(async () => {
    assert.equal(await prepared?.space.dispose(), true);
    // The junctions are gone, the modules of Windows are not
    await fs.access(path.join(process.env.SystemRoot ?? "", "System32", "WindowsPowerShell", "v1.0", "Modules", "Dism", "Dism.psd1"));
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
    for (const d of decoys) await fs.rm(d, { recursive: true, force: true });
  });

  const call = async (version: string, command: string): Promise<string> => {
    const { space, shells } = prepared;
    const shell = shells.find((s) => s.version === version);
    assert.ok(shell);
    const args = enterSpaceArguments(space, shell, scripts, { interactive: false, module: path.join(space.project, "App", "App.psm1") });
    const at = args.indexOf("-File");
    const quoted = args.slice(at + 1).map((a) => (/^-\w+$/.test(a) ? a : `'${a.replace(/'/g, "''")}'`)).join(" ");
    let output = "";
    await run(space, { file: shell.file, args: [...args.slice(0, at), "-Command", `. ${quoted}; ${command}`], cwd: space.project }, { onOutput: (t) => (output += t) });
    return output.trim();
  };
  const found = (names: string) => `(('${names}' -split ' ') | ForEach-Object { if (Get-Command $_ -ErrorAction SilentlyContinue) { $_ } }) -join ' '`;

  const there = "Get-WindowsImage Compress-Archive Get-FileHash Get-Acl Get-ChildItem Invoke-Pester Get-App";
  const missing = "Get-Disk Get-NetIPAddress Get-CimInstance Get-WinEvent Start-ThreadJob Install-Module Install-PSResource Get-ScheduledTask Get-WinSpaceDecoy";
  for (const version of ["5.1", "7.6.11"]) {
    it(`PowerShell ${version} finds and imports nothing else`, async () => {
      // Pester 6 warns in 7 when CimCmdlets is not listed, see P29
      assert.equal((await call(version, found(`${there} ${missing}`))).split(/\r?\n/).at(-1), there);
      const imports = `foreach ($m in 'Storage', 'CimCmdlets', 'PackageManagement', '${DECOY}') { try { Import-Module $m -ErrorAction Stop; "loaded $m" } catch { } }; 'end'`;
      assert.equal(await call(version, imports), "end");
      const listed = (await call(version, "(Get-Module -ListAvailable).Name | Sort-Object -Unique")).split(/\r?\n/);
      assert.deepEqual(listed.filter((n) => n !== "PSReadLine"), ["Dism", "Microsoft.PowerShell.Archive", "Microsoft.PowerShell.Management", "Microsoft.PowerShell.Security", "Microsoft.PowerShell.Utility", "Pester"]);
    });

    it(`tests in PowerShell ${version} see the same`, async () => {
      const file = path.join(input.project, "A.Tests.ps1");
      await fs.writeFile(file, `Describe 'A' {
  It 'has <_>' -TestCases @('Get-WindowsImage', 'Compress-Archive', 'Get-FileHash') { Get-Command $_ | Should -Not -BeNullOrEmpty }
  It 'lacks <_>' -TestCases @('Get-Disk', 'Get-CimInstance', 'Get-WinSpaceDecoy') { Get-Command $_ -ErrorAction SilentlyContinue | Should -BeNullOrEmpty }
  It 'imports the module' { Import-Module App; Get-App | Should -Be 'app' }
  It 'sees no helpers' { Get-Variable Load -ErrorAction SilentlyContinue | Should -BeNullOrEmpty }
}`);
      const report = await runPester({ ...input, version, files: [file] }, { signal, onOutput: () => undefined, onStep: () => undefined });
      assert.deepEqual([report.errors, report.tests.length, report.tests.filter((t) => t.result !== "passed")], [[], 8, []]);
    });
  }

  it("child processes see no installed modules, except the one folder of P01", async () => {
    const inner = found(`${there} ${missing}`).replace(/\$/g, "`$");
    const five = path.join(process.env.SystemRoot ?? "", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const seven = prepared.shells.find((s) => s.edition === "7")?.file ?? "";
    // 5.1 still finds every module of Windows there, see P28
    for (const version of ["5.1", "7.6.11"]) {
      const names = await call(version, `& '${five}' -NoProfile -Command "${inner}"`);
      assert.match(names, /Get-WindowsImage/);
      assert.doesNotMatch(names, /Get-WinSpaceDecoy/);
    }
    const names = await call("7.6.11", `& '${seven}' -NoProfile -Command "${inner}"`);
    assert.match(names, /Get-WindowsImage/);
    assert.doesNotMatch(names, /Get-Disk|Get-CimInstance|Start-ThreadJob|Install-Module|Install-PSResource/);
  });

  it("a listed module made for 5.1 works in 7 too", async () => {
    const yaml = path.join(input.project, "winspace.yaml");
    const text = await fs.readFile(yaml, "utf8");
    const mine = prepared;
    await fs.writeFile(yaml, text.replace(/systemModules: .*/, "systemModules: [BitsTransfer]"));
    prepared = await prepareSpace(input, { signal, onStep: () => undefined });
    try {
      assert.match(await call("7.6.11", "Import-Module BitsTransfer; (Get-Command Get-BitsTransfer).Name"), /^Get-BitsTransfer$/m);
    } finally {
      await prepared.space.dispose();
      prepared = mine;
      await fs.writeFile(yaml, text);
    }
  });
});

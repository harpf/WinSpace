import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";

const extension = path.resolve(import.meta.dirname, "../..");
const cli = path.join(extension, "dist", "cli");

it("the command line works as a folder of its own with the example", { skip: process.platform !== "win32" }, async () => {
  execFileSync(process.execPath, ["build.mjs", "--production"], { cwd: extension });
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
  try {
    const [project, root, tool] = [path.join(tmp, "project"), path.join(tmp, "root"), path.join(tmp, "tool")];
    await fs.cp(path.resolve(extension, "../examples/powershell-module"), project, { recursive: true });
    await fs.cp(cli, tool, { recursive: true });
    const call = (args: string[], input = "") => {
      const [command = "", ...rest] = args;
      const r = spawnSync(process.execPath, [path.join(tool, "winspace.cjs"), command, "--root", root, ...rest], { cwd: project, encoding: "utf8", input });
      console.log(`${args.join(" ")} -> ${r.status}\n${r.stdout}\n${r.stderr}`);
      return { code: r.status, out: r.stdout.trim(), err: r.stderr };
    };

    // As users start it, through winspace.cmd
    const version = spawnSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/c", "winspace.cmd", "--version"], { cwd: tool, encoding: "utf8" });
    assert.match(version.stdout, /^\d+\.\d+\.\d+/);
    assert.equal(call(["check"]).code, 0);

    const test = call(["test", "--locked", "--json", "--junit", "out/results.xml"]);
    const result = JSON.parse(test.out) as { ok: boolean; runs: { powershell: string; tests: unknown[] }[] };
    assert.deepEqual([test.code, result.ok, result.runs.map((r) => [r.powershell, r.tests.length])], [0, true, [["5.1", 10], ["7.6.11", 10]]]);
    const junit = path.join(project, "out", "results.xml");
    // The XML reader of Windows decides whether the file is valid
    const count = spawnSync("powershell.exe", ["-NoProfile", "-Command", `([xml] [IO.File]::ReadAllText('${junit}')).SelectNodes('//testcase').Count`], { encoding: "utf8" });
    assert.equal(count.stdout.trim(), "20");

    // Without the entry for Pester nothing is loaded, and the file stays as it is
    const lock = path.join(project, "winspace.lock");
    const before = await fs.readFile(lock, "utf8");
    const { powershellModules, ...others } = JSON.parse(before) as { powershellModules: object };
    assert.ok("Pester" in powershellModules);
    const without = JSON.stringify({ ...others, powershellModules: {} });
    await fs.writeFile(lock, without);
    const refused = call(["test", "--locked", "--json"]);
    assert.deepEqual([refused.code, (JSON.parse(refused.out) as { error: { code: string } }).error.code, await fs.readFile(lock, "utf8")], [125, "LOCK_OUTDATED", without]);
    // Without the option the entry is added again, with the same checksum
    assert.equal(call(["test", "--quiet", "--powershell", "7.6.11"]).code, 0);
    assert.equal(await fs.readFile(lock, "utf8"), before.replaceAll("\r\n", "\n"));

    await fs.writeFile(path.join(project, "Broken.Tests.ps1"), "Describe 'x' { It 'fails' { 1 | Should -Be 2 } }");
    const failed = call(["test", "--powershell", "7.6.11", "Broken.Tests.ps1"]);
    assert.equal(failed.code, 1);
    assert.match(failed.out, /PowerShell 7\.6\.11: 0 passed, 1 failed, 0 skipped$/);

    for (const powershell of ["5.1", "7.6.11"]) {
      const run = (...args: string[]) => call(["run", "--powershell", powershell, ...args]);
      // The module of the project is loaded, umlauts arrive, and the own exit code counts
      const text = run("-c", "Set-Setting -Path $env:TEMP\\a.conf -Name city -Value \"M$([char]0xFC)nchen\"; Get-Setting -Path $env:TEMP\\a.conf -Name city; $PSVersionTable.PSVersion.Major; exit 3");
      assert.deepEqual([text.code, text.out.split(/\r?\n/)], [3, ["München", powershell.slice(0, 1)]]);
      // Nothing is left from the first call
      assert.equal(run("-c", "Test-Path $env:TEMP\\a.conf").out, "False");
      await fs.writeFile(path.join(project, "Build it.ps1"), "param([string] $Name, [switch] $Fast)\n\"$Name $Fast $((Get-Location).ProviderPath)\"\nif ($Name -eq 'stop') { throw 'stopped' }\n");
      assert.deepEqual(run("Build it.ps1", "-Name", "a \"b\" 'c'", "-Fast").out, `a "b" 'c' True ${project}`);
      const stopped = run("Build it.ps1", "-Name", "stop");
      assert.equal(stopped.code, 1);
      assert.match(stopped.out + stopped.err, /stopped/);
      assert.match(run("-c", "try { Install-Module Pester } catch { \"$_\" }").out, /blocked in a space/);
    }

    const exec = call(["exec", "--quiet", "--", "cmd", "/d", "/c", "more & echo %USERPROFILE%& exit 5"], "from the input\n");
    assert.deepEqual([exec.code, exec.err], [5, ""]);
    assert.match(exec.out, /from the input/);
    assert.ok(exec.out.toLowerCase().includes(path.join(root, "spaces").toLowerCase()), exec.out);
    assert.match(call(["exec", "npm", "--version"]).err, /TOOL_NOT_AVAILABLE/);
    assert.deepEqual(await fs.readdir(path.join(root, "spaces")), []);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
  }
});

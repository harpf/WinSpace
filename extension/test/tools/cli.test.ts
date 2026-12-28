import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { isRunning } from "../../src/core/delete.ts";
import { startRepository } from "../repositoryServer.ts";
import { makeZip } from "../unit/zip.ts";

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

    const test = call(["test", "--locked", "--json", "--junit", "out/results.xml", "--coverage", "out/coverage.xml"]);
    const result = JSON.parse(test.out) as { ok: boolean; runs: { powershell: string; tests: unknown[] }[] };
    assert.deepEqual([test.code, result.ok, result.runs.map((r) => [r.powershell, r.tests.length])], [0, true, [["5.1", 10], ["7.6.11", 10]]]);
    // 5.1 and 7 have executed the same lines; the message for a missing setting is one of them
    const { coverage } = JSON.parse(test.out) as { coverage: { percent: number; commands: number; files: { file: string; missedLines: number[] }[] } };
    assert.deepEqual(coverage.files.map((f) => f.file), [path.join(project, "SettingsFile", "SettingsFile.psm1")]);
    assert.ok(coverage.percent > 80 && coverage.commands > 10, JSON.stringify(coverage));
    const reading = spawnSync("powershell.exe", ["-NoProfile", "-Command", `$c = ([xml] [IO.File]::ReadAllText('${path.join(project, "out", "coverage.xml")}')).coverage; $c.packages.package.classes.class.filename; [int] $c.'lines-valid' -gt 10`], { encoding: "utf8" });
    assert.deepEqual(reading.stdout.trim().split(/\r?\n/), ["SettingsFile/SettingsFile.psm1", "True"]);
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

    // Two versions of PowerShell 7 and of Pester, one of each not in winspace.yaml
    await fs.writeFile(path.join(project, "winspace.matrix.yaml"), "version: 1\npowershell:\n  testMatrix:\n    powershell: [\"5.1\", \"7.5.4\"]\n    dependencies:\n      Pester: [\"6.2.0\", \"6.3.0\"]\n");
    interface MatrixRun { label: string; ok: boolean; matrix: { Pester: string }; modules: { name: string; version: string }[] }
    const matrix = () => {
      const { code, out } = call(["test", "--profile", "matrix", "--json", "--quiet", "--junit", "out/matrix.xml"]);
      return { code, runs: (JSON.parse(out) as { runs: MatrixRun[] }).runs };
    };
    const first = matrix();
    assert.deepEqual([first.code, first.runs.map((r) => r.label)], [0, ["PowerShell 5.1, Pester 6.2.0", "PowerShell 5.1, Pester 6.3.0", "PowerShell 7.5.4, Pester 6.2.0", "PowerShell 7.5.4, Pester 6.3.0"]]);
    for (const r of first.runs) assert.equal(r.modules.find((m) => m.name === "Pester")?.version, r.matrix.Pester);
    const matrixLock = path.join(project, "winspace.matrix.lock");
    const written = await fs.readFile(matrixLock, "utf8");
    const sections = (JSON.parse(written) as { testMatrix: Record<string, { tools: object; powershellModules: object }> }).testMatrix;
    // Only what differs from the usual versions; 5.1 with Pester 6.3.0 is usual
    assert.deepEqual(Object.entries(sections).map(([id, s]) => [id, Object.keys(s.tools).length, Object.keys(s.powershellModules).length]), [["5.1, Pester 6.2.0", 0, 1], ["7.5.4, Pester 6.2.0", 1, 1], ["7.5.4, Pester 6.3.0", 1, 0]]);
    const locked = call(["test", "--profile", "matrix", "--locked", "--quiet", "--powershell", "7.5.4"]);
    assert.equal(locked.code, 0);
    assert.match(locked.out, /PowerShell 7\.5\.4, Pester 6\.2\.0: 10 passed/);
    assert.equal(await fs.readFile(matrixLock, "utf8"), written);

    // A space for several calls
    const timed = (args: string[]) => {
      const begin = performance.now();
      return { ...call(args), ms: Math.round(performance.now() - begin) };
    };
    const kept = timed(["start", "--quiet"]);
    assert.deepEqual([kept.code, kept.err], [0, ""]);
    const id = kept.out;
    const times: number[] = [];
    for (const powershell of ["5.1", "7.6.11"]) {
      const run = (...args: string[]) => {
        const r = timed(["run", "--space", id, "--powershell", powershell, ...args]);
        times.push(r.ms);
        return r;
      };
      const text = run("-c", "Set-Setting -Path $env:TEMP\\kept.conf -Name city -Value \"M$([char]0xFC)nchen\"; $left = 1; exit 3");
      assert.equal(text.code, 3, text.err);
      assert.equal(run("-c", "Get-Setting -Path $env:TEMP\\kept.conf -Name city; $PSVersionTable.PSVersion.Major; $null -eq $left").out.replaceAll("\r", ""), `München\n${powershell.slice(0, 1)}\nTrue`);
      await fs.writeFile(path.join(project, "Kept.ps1"), "param([string] $Name)\n\"$Name $PWD\"\n[Console]::Error.WriteLine('to error')\n");
      const file = run("Kept.ps1", "-Name", "a \"b\" 'c'");
      assert.deepEqual([file.out, file.err.trim(), file.code], [`a "b" 'c' ${project}`, "to error", 0]);
      assert.match(run("-c", "try { Install-Module Pester } catch { \"$_\" }").out, /blocked in a space/);
    }
    console.log(`::notice title=kept space::start ${kept.ms} ms, calls ${times.join(", ")} ms`);
    assert.equal(call(["exec", "--space", id, "--", "cmd", "/d", "/c", "exit 9"]).code, 9);
    // As from an agent: the input stays open, and nobody writes to it
    const open = spawn(process.execPath, [path.join(tool, "winspace.cjs"), "run", "--root", root, "--space", id, "-c", "exit 8"], { cwd: project, stdio: ["pipe", "ignore", "inherit"] });
    assert.equal(await new Promise((resolve) => open.once("exit", resolve)), 8);
    const background = Number(call(["run", "--space", id, "-c", "(Start-Process ping.exe -ArgumentList '-n 300 127.0.0.1' -WindowStyle Hidden -PassThru).Id"]).out);
    assert.ok(isRunning(background), "programs in the background stay between calls");
    assert.match(call(["list"]).out, new RegExp(id));
    assert.equal(call(["test", "--quiet", "--powershell", "5.1"]).code, 0);
    assert.equal(call(["end", id]).code, 0);
    for (let i = 0; i < 50 && isRunning(background); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(isRunning(background), false);
    assert.equal(call(["run", "--space", id, "-c", "1"]).code, 125);
    // Through cmd, whose output must not stay open for the process in the background
    const viaCmd = spawnSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/c", "winspace.cmd", "start", "--quiet", "--project", project, "--root", root], { cwd: tool, encoding: "utf8", timeout: 120_000 });
    assert.equal(viaCmd.status, 0, viaCmd.stderr);
    // A keeper that is ended by force takes its programs with it, and the next call cleans up
    const orphan = Number(call(["run", "--space", viaCmd.stdout.trim(), "-c", "(Start-Process ping.exe -ArgumentList '-n 300 127.0.0.1' -WindowStyle Hidden -PassThru).Id"]).out);
    assert.ok(isRunning(orphan));
    process.kill(Number(viaCmd.stdout.split("-")[0]));
    for (let i = 0; i < 100 && isRunning(orphan); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(isRunning(orphan), false);

    // "clean" removes folders at each start, but never while another space works in the project
    execFileSync("git", ["init", "-q"], { cwd: project });
    await fs.writeFile(path.join(project, ".gitignore"), "node_modules/\n");
    await fs.writeFile(path.join(project, "winspace.clean.yaml"), "version: 1\nclean: [node_modules]\n");
    const inside = path.join(project, "node_modules", "a");
    const there = () => fs.stat(inside).then(() => true, () => false);
    await fs.mkdir(inside, { recursive: true });
    const holding = call(["start", "--quiet"]).out;
    const cleaning = ["exec", "--profile", "clean", "--quiet", "--", "cmd", "/d", "/c", "exit 0"];
    const blocked = call(cleaning);
    assert.deepEqual([blocked.code, await there()], [125, true], blocked.err);
    assert.match(blocked.err, /CLEAN_REFUSED: "node_modules" cannot be cleaned, because another space/);
    assert.equal(call(["test", "--profile", "clean", "--quiet", "--powershell", "5.1"]).code, 0, "tests do not clean");
    assert.ok(await there());
    assert.equal(call(["end", holding]).code, 0);
    assert.equal(call(cleaning).code, 0);
    assert.equal(await there(), false);

    // "setup" in both versions of PowerShell, with the modules of the space
    const find = (shell: string) => `${shell} -NoProfile -Command "'M' + [char]0xFC + 'nchen ' + (Get-Module -ListAvailable Pester).Version"`;
    await fs.writeFile(path.join(project, "winspace.setup.yaml"), `version: 1\nsetup: ${JSON.stringify([find("powershell"), find("pwsh"), "echo %WINSPACE%>setup.txt"])}\n`);
    const ready = call(["exec", "--profile", "setup", "--", "cmd", "/d", "/c", "type setup.txt & echo %WINSPACE%"]);
    assert.equal(ready.code, 0, ready.err);
    assert.equal(ready.err.split(/\r?\n/).filter((l) => l === "  München 6.3.0").length, 2, ready.err);
    const [first2, second2] = ready.out.split(/\r?\n/);
    assert.equal(first2?.trim(), second2?.trim(), "setup and the call share the space");
    await fs.writeFile(path.join(project, "winspace.setup.yaml"), "version: 1\nsetup: [\"echo why it fails& exit 6\"]\n");
    for (const args of [["exec", "--profile", "setup", "--quiet", "--", "cmd"], ["start", "--profile", "setup", "--quiet"]]) {
      const failed = call(args);
      assert.deepEqual([failed.code, failed.err.trim().split(/\r?\n/)], [125, ["why it fails", "SETUP_FAILED: The setup command \"echo why it fails& exit 6\" failed with exit code 6."]]);
    }
    const failure = JSON.parse(call(["start", "--profile", "setup", "--quiet", "--json"]).out) as { error: { code: string; details: string } };
    assert.deepEqual([failure.error.code, failure.error.details], ["SETUP_FAILED", "why it fails"]);
    assert.equal(call(["test", "--profile", "setup", "--quiet", "--powershell", "5.1"]).code, 0, "tests need no setup");

    // A program that detaches itself ends with the call
    const detached = call(["run", "--quiet", "-c", "(Start-Process ping.exe -ArgumentList '-n 300 127.0.0.1' -WindowStyle Hidden -PassThru).Id"]);
    assert.equal(detached.code, 0);
    assert.ok(Number(detached.out) > 0, detached.out);
    for (let i = 0; i < 50 && isRunning(Number(detached.out)); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(isRunning(Number(detached.out)), false);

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

    const nuspec = "<package><metadata><id>Company.Tools</id><version>1.0.0</version></metadata></package>";
    const repository = await startRepository({ "Company.Tools": { "1.0.0": makeZip([{ name: "Company.Tools.nuspec", content: nuspec }, { name: "Company.Tools.psd1", content: "@{ ModuleVersion = '1.0.0' }" }]) } }, "me:s3cret-t0ken");
    try {
      await fs.writeFile(path.join(project, "winspace.private.yaml"), `version: 1\npowershell:\n  dependencies:\n    Company.Tools: { version: "1.0.0", repository: company }\n  repositories: { company: "${repository.v3}" }\n`);
      // Not spawnSync: the repository runs in this process
      const load = (...login: string[]) => new Promise<{ code: number | null; text: string }>((resolve) => {
        const child = spawn(process.execPath, [path.join(tool, "winspace.cjs"), "run", "--root", root, "--profile", "private", "--allow-http", "127.0.0.1", ...login, "-c", "(Get-Module -ListAvailable Company.Tools).Version.ToString(); Get-ChildItem env: | ForEach-Object { $_.Value }"], { cwd: project, env: { ...process.env, FEED: "me:s3cret-t0ken" } });
        let text = "";
        for (const stream of [child.stdout, child.stderr]) stream.on("data", (d: Buffer) => (text += d.toString()));
        child.on("close", (code) => resolve({ code, text }));
      });
      const refused = await load();
      assert.equal(refused.code, 125, refused.text);
      assert.match(refused.text, /REPOSITORY_LOGIN: .*given with --login/);
      const loaded = await load("--login", `${repository.v3}=FEED`);
      assert.equal(loaded.code, 0, loaded.text);
      assert.match(loaded.text, /^1\.0\.0\r?$/m);
      const secrets = ["s3cret-t0ken", Buffer.from("me:s3cret-t0ken").toString("base64")];
      const lockText = await fs.readFile(path.join(project, "winspace.private.lock"), "utf8");
      assert.ok(!secrets.some((s) => loaded.text.includes(s) || lockText.includes(s)));
    } finally {
      repository.close();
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

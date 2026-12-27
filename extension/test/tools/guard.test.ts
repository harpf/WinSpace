import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it, type TestContext } from "node:test";
import { isRunning } from "../../src/core/delete.ts";
import { run } from "../../src/core/processes.ts";
import { createSpace, type Space } from "../../src/core/space.ts";

const skip = process.platform !== "win32";
const scripts = path.resolve(import.meta.dirname, "../../scripts");
const powershell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
/** Starts a program that has lost its parent when PowerShell ends. */
const detach = "$p = Start-Process ping.exe -ArgumentList '-n 300 127.0.0.1' -WindowStyle Hidden -PassThru; [Console]::Out.Write($p.Id)";

async function folder(t: TestContext) {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
  t.after(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 }));
  return tmp;
}
const create = (tmp: string, guard?: { scripts: string; log: (text: string) => void }) => createSpace(path.join(tmp, "root"), { kind: "session", project: tmp, tools: [], env: {}, ...(guard && { guard }) });
async function startDetached(space: Space): Promise<number> {
  let output = "";
  const { code } = await run(space, { file: powershell, args: ["-NoProfile", "-NonInteractive", "-Command", detach], cwd: space.paths.temp }, { onOutput: (text) => (output += text) });
  assert.equal(code, 0, output);
  const pid = Number(output.trim());
  assert.ok(pid > 0 && isRunning(pid), output);
  return pid;
}
async function ends(pid: number): Promise<boolean> {
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (!isRunning(pid)) return true;
  process.kill(pid);
  return false;
}

it("a program that detaches itself ends with its space, and only with the guard", { skip }, async (t) => {
  const tmp = await folder(t);
  const log: string[] = [];
  const begin = performance.now();
  const [one, other] = await Promise.all([create(tmp, { scripts, log: (x) => log.push(x) }), create(tmp, { scripts, log: (x) => log.push(x) })]);
  await one.guarded();
  console.log(`::notice title=guard ready::${Math.round(performance.now() - begin)} ms`);
  const [mine, theirs] = [await startDetached(one), await startDetached(other)];
  assert.equal(await one.dispose({ retries: 20, delayMs: 100 }), true, "nothing keeps the folder open");
  assert.ok(await ends(mine));
  assert.ok(isRunning(theirs), "programs of other spaces keep running");
  await other.dispose();
  assert.ok(await ends(theirs));
  assert.deepEqual(log, []);

  const without = await create(tmp);
  const survivor = await startDetached(without);
  await without.dispose();
  assert.ok(isRunning(survivor), "otherwise this test shows nothing");
  process.kill(survivor);
});

it("a space works without its guard and says so once", { skip }, async (t) => {
  const tmp = await folder(t);
  const log: string[] = [];
  const space = await create(tmp, { scripts: tmp, log: (x) => log.push(x) });
  const pid = await startDetached(space);
  process.kill(pid);
  await space.dispose();
  assert.equal(log.length, 1, log.join("\n"));
  assert.match(log[0] ?? "", /^Programs that detach themselves may survive .*: ./);
});

it("programs end if WinSpace is ended by force", { skip }, async (t) => {
  const tmp = await folder(t);
  const source = `
    import { createSpace } from ${JSON.stringify(new URL("../../src/core/space.ts", import.meta.url).href)};
    import { run } from ${JSON.stringify(new URL("../../src/core/processes.ts", import.meta.url).href)};
    const [tmp, scripts, file, text] = process.argv.slice(2);
    const space = await createSpace(tmp + "\\\\root", { kind: "session", project: tmp, tools: [], env: {}, guard: { scripts, log: console.error } });
    await run(space, { file, args: ["-NoProfile", "-NonInteractive", "-Command", text], cwd: tmp }, { onOutput: (t) => process.stdout.write(t) });
    process.stdout.write("|");
    setInterval(() => undefined, 1000);`;
  const file = path.join(tmp, "owner.mts");
  await fs.writeFile(file, source);
  const owner = spawn(process.execPath, [file, tmp, scripts, powershell, detach], { stdio: ["ignore", "pipe", "inherit"] });
  let output = "";
  await new Promise<void>((resolve, reject) => {
    owner.stdout.setEncoding("utf8").on("data", (text: string) => {
      output += text;
      if (output.includes("|")) resolve();
    });
    owner.once("exit", (code) => reject(new Error(`owner ended with ${code}`)));
  });
  const pid = Number(output.split("|")[0]);
  assert.ok(isRunning(pid), output);
  owner.kill();
  assert.ok(await ends(pid));
});

// Calls into Windows from a script can look suspicious. This scan does not cover the check while it runs.
it("Defender finds nothing in the script", { skip }, async (t) => {
  const scanner = "C:\\Program Files\\Windows Defender\\MpCmdRun.exe";
  if (!(await fs.stat(scanner).then(() => true, () => false))) return t.skip("no Defender");
  const { status, stdout } = spawnSync(scanner, ["-Scan", "-ScanType", "3", "-File", path.join(scripts, "Guard.ps1"), "-DisableRemediation"], { encoding: "utf8" });
  console.log(`::notice title=Defender::${status} ${stdout.trim().replace(/\s+/g, " ")}`);
  assert.doesNotMatch(stdout, /found [1-9]\d* threat/i);
});

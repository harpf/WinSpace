import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import * as path from "node:path";
import { createInterface } from "node:readline";
import { it } from "node:test";

const ps = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const flags = ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned"];
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function start(args: string[]) {
  const child: ChildProcess = spawn(ps, [...flags, ...args], { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
  const next = async () => String((await lines.next()).value);
  return { child, next, say: (t: string) => child.stdin!.write(`${t}\n`) };
}
async function guard(way: string) {
  const begin = performance.now();
  const g = start(["-File", path.join(import.meta.dirname, "Guard.ps1"), way]);
  assert.equal(await g.next(), "ready");
  return { ...g, ms: Math.round(performance.now() - begin) };
}
/** A shell starts a program and ends, so the program has lost its parent. */
async function orphan(assign: (pid: number) => Promise<void>, how: string) {
  const shell = start(["-Command", `[Console]::Out.WriteLine('up'); $null = [Console]::In.ReadLine(); ${how}`]);
  assert.equal(await shell.next(), "up");
  await assign(shell.child.pid!);
  shell.say("go");
  const pid = Number(await shell.next());
  await wait(1500);
  assert.ok(!alive(shell.child.pid!) && alive(pid), `shell ended, program ${pid} runs`);
  return pid;
}
const direct = "$p = Start-Process ping.exe -ArgumentList '-n 300 127.0.0.1' -WindowStyle Hidden -PassThru; [Console]::Out.WriteLine($p.Id)";
const viaWmi = "$r = Invoke-CimMethod Win32_Process -MethodName Create -Arguments @{ CommandLine = 'ping.exe -n 300 127.0.0.1' }; [Console]::Out.WriteLine($r.ProcessId)";

it("spike 1.34", { skip: process.platform !== "win32", timeout: 180_000 }, async () => {
  const results: string[] = [];
  const nobody = await orphan(() => Promise.resolve(), direct);
  results.push(`no guard: survives=${alive(nobody)}`);
  process.kill(nobody);
  for (const way of ["emit", "addtype"]) {
    const times: number[] = [];
    for (const end of ["stdin", "kill", "wmi"]) {
      const g = await guard(way);
      times.push(g.ms);
      const assign = async (pid: number) => { g.say(String(pid)); assert.equal(await g.next(), `${pid} True`); };
      const pid = await orphan(assign, end === "wmi" ? viaWmi : direct);
      if (end === "stdin") {
        const kb = execFileSync("tasklist", ["/FI", `PID eq ${g.child.pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" }).trim();
        results.push(`${way}: ${kb}`);
      }
      if (end === "kill") g.child.kill(); else g.child.stdin!.end();
      await wait(1500);
      results.push(`${way}, end by ${end}: survives=${alive(pid)}`);
      if (alive(pid)) process.kill(pid);
    }
    results.push(`${way} start: ${times.join(", ")} ms`);
  }
  console.log(results.map((r) => `SPIKE ${r}`).join("\n"));
});

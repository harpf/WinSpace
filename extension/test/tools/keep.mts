import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { HttpClient } from "../../src/core/http.ts";
import { commandArguments } from "../../src/core/powershell.ts";
import { prepareSpace } from "../../src/core/prepare.ts";
const [mode, dir = "", version = "", text = ""] = process.argv.slice(2);
const state = path.join(dir, "state.json");
const scripts = path.resolve(import.meta.dirname, "../../scripts");
if (mode === "start") {
  const child = spawn(process.execPath, [import.meta.filename, "own", dir], { detached: true, stdio: "ignore", windowsHide: true, cwd: "C:\\" });
  child.unref();
  while (!fs.existsSync(state)) await new Promise((r) => setTimeout(r, 30));
  console.log("started", child.pid);
} else if (mode === "own") {
  try {
    const p = await prepareSpace({ project: path.join(dir, "project"), profile: "", root: path.join(dir, "root"), scripts, http: new HttpClient(), readRules: () => Promise.resolve({}), log: () => undefined }, { signal: new AbortController().signal, onStep: () => undefined });
    const pipe = `\\\\.\\pipe\\winspace-${p.space.id}`;
    net.createServer((s) => s.on("error", () => undefined).on("data", (d) => {
      const pid = Number(d.toString());
      if (pid === 0) { void p.space.dispose().then((ok) => { fs.writeFileSync(path.join(dir, "ended"), String(ok)); process.exit(0); }); return; }
      p.space.track(pid); s.end("ok");
    })).listen(pipe, () => {
      fs.writeFileSync(`${state}.tmp`, JSON.stringify({ pipe, env: p.space.env, paths: p.space.paths, systemModules: p.space.systemModules, shells: p.shells }));
      fs.renameSync(`${state}.tmp`, state);
    });
  } catch (e) { fs.writeFileSync(path.join(dir, "error"), String((e as Error).stack)); fs.writeFileSync(state, "{}"); }
} else {
  const s = JSON.parse(fs.readFileSync(state, "utf8"));
  const tell = (pid: number) => new Promise<void>((resolve, reject) => { const c = net.connect(s.pipe, () => c.write(String(pid))); c.on("close", () => resolve()).on("error", reject).resume(); });
  if (mode === "end") await tell(0);
  else {
    const request = path.join(s.paths.root, `command-${process.pid}.txt`);
    fs.writeFileSync(request, text);
    const shell = s.shells.find((x: any) => x.version === version);
    const child = spawn(shell.file, commandArguments(s as any, shell, scripts, request, path.join(dir, "project", "SettingsFile", "SettingsFile.psd1")), { env: s.env, cwd: path.join(dir, "project"), stdio: "inherit" });
    await tell(child.pid!);
    process.exitCode = await new Promise<number>((r) => child.on("close", (c) => r(c ?? -1)));
  }
}

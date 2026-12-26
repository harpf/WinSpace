import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { isRunning } from "../../src/core/delete.ts";
import { run } from "../../src/core/processes.ts";
import { cleanLeftovers, createSpace, type Space, type SpaceOptions } from "../../src/core/space.ts";
import { code } from "./expect.ts";
import { makeZip } from "./zip.ts";

const fast = { retries: 2, delayMs: 20 };
const windows = process.platform === "win32";
let tmp: string, root: string, project: string;
const spaces = () => fs.readdir(path.join(root, "spaces"));
const create = (options: Partial<SpaceOptions> = {}) => createSpace(root, { kind: "session", project, tools: [], env: {}, ...options });
const node = (space: Space, script: string, io?: Parameters<typeof run>[2]) => run(space, { file: process.execPath, args: ["-e", script], cwd: project }, io);
async function until(what: string, check: () => boolean | Promise<boolean>): Promise<void> {
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 30))) if (await check()) return;
  throw new Error(`Timeout: ${what}`);
}
/** ID of a process that has ended. */
function deadPid(): number {
  const { pid } = spawnSync(process.execPath, ["-e", ""]);
  assert.equal(isRunning(pid), false);
  return pid;
}

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "win space ä-")));
  [root, project] = [path.join(tmp, "root"), path.join(tmp, "my project")];
  await fs.mkdir(project);
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

describe("createSpace", () => {
  it("creates an empty space each time", async () => {
    const [a, b] = [await create(), await create()];
    assert.notEqual(a.id, b.id);
    assert.deepEqual((await fs.readdir(a.paths.root)).sort(), ["cache", "home", "modules", "space.json", "temp", "tools"]);
    const info = JSON.parse(await fs.readFile(path.join(a.paths.root, "space.json"), "utf8")) as Record<string, unknown>;
    assert.deepEqual([info.owner, info.project, info.kind], [process.pid, project, "session"]);
    assert.deepEqual([await a.dispose(), await b.dispose()], [true, true]);
    assert.deepEqual(await spaces(), []);
    assert.deepEqual(await fs.readdir(project), []);
  });

  it("unpacks tools and uses their environment", async () => {
    const file = path.join(tmp, "tool.zip");
    await fs.writeFile(file, makeZip([{ name: "tool-1/bin/x.txt", content: "x" }]));
    const space = await create({
      tools: [
        { id: "tool", archive: { file, options: { root: "tool-1" } }, environment: (folder = "") => ({ path: [path.join(folder, "bin")], variables: { TOOL: folder } }) },
        { id: "builtin", environment: (folder) => ({ path: [], variables: { BUILTIN: String(folder) } }) },
      ],
    });
    assert.equal(await fs.readFile(path.join(space.env.TOOL ?? "", "bin", "x.txt"), "utf8"), "x");
    assert.equal(space.env.BUILTIN, "undefined");
    assert.ok(space.env.PATH?.includes(path.join(space.paths.tools, "tool", "bin")));
  });

  it("leaves nothing behind after an error or a cancel", async () => {
    const file = path.join(tmp, "bad.zip");
    await fs.writeFile(file, "no zip");
    const tool = { id: "tool", archive: { file }, environment: () => ({ path: [], variables: {} }) };
    await assert.rejects(create({ tools: [tool] }), code("ARCHIVE_INVALID"));
    const reason = new Error("cancelled");
    const controller = new AbortController();
    const cancelling = { id: "x", environment: () => (controller.abort(reason), { path: [], variables: {} }) };
    await assert.rejects(create({ tools: [cancelling], signal: controller.signal }), reason);
    assert.deepEqual(await spaces(), []);
  });

  it("refuses if \"spaces\" is a link", async () => {
    await fs.mkdir(root);
    await fs.symlink(project, path.join(root, "spaces"), "junction");
    await assert.rejects(create(), code("DELETE_REFUSED", /link/));
    assert.deepEqual(await fs.readdir(project), []);
  });
});

describe("processes in a space", () => {
  it("see only the environment of the space", async () => {
    process.env.WS_TEST_SECRET = "leak";
    const space = await create({ env: { MINE: "ä" } });
    delete process.env.WS_TEST_SECRET;
    let out = "";
    assert.deepEqual(await node(space, "console.log(JSON.stringify([process.env, os.homedir(), os.tmpdir(), process.cwd()]))", { onOutput: (t) => (out += t) }), { code: 0 });
    const [env, home, temp, cwd] = JSON.parse(out) as [Record<string, string>, string, string, string];
    assert.deepEqual(Object.keys(env).filter((k) => !(k in space.env)), []);
    assert.deepEqual([env.MINE, home, temp, cwd], ["ä", space.paths.home, space.paths.temp, project]);
  });

  it("find nothing from an earlier space", async () => {
    const script = "for (const d of ['TEMP','APPDATA','LOCALAPPDATA','HOME']) { const f = path.join(process.env[d], 'trace'); if (fs.existsSync(f)) process.exit(9); fs.writeFileSync(f, 'x'); }";
    for (let i = 0; i < 2; i++) {
      const space = await create();
      assert.deepEqual(await node(space, script), { code: 0 });
      assert.equal(await space.dispose(), true);
    }
  });

  it("pass on output and exit code", async () => {
    const space = await create();
    let out = "";
    assert.deepEqual(await node(space, "console.log('one'); console.error('zwei ü'); process.exitCode = 7", { onOutput: (t) => (out += t) }), { code: 7 });
    assert.ok(out.includes("one") && out.includes("zwei ü"));
    await assert.rejects(run(space, { file: path.join(tmp, "missing.exe"), args: [], cwd: project }), { code: "ENOENT" });
    await assert.rejects(run(space, { file: "node", args: [], cwd: project }), /full path/);
  });

  /** Starts a child that starts another one; both write their ID and then wait. */
  const tree = (file: string) => `
    const wait = "setInterval(() => {}, 1000)";
    const c = require("child_process").spawn(process.execPath, ["-e", wait], { stdio: "inherit" });
    fs.writeFileSync(${JSON.stringify(file)}, process.pid + " " + c.pid); eval(wait);`;
  async function pids(file: string): Promise<number[]> {
    await until("children start", async () => (await fs.readFile(file, "utf8").catch(() => "")).includes(" "));
    return (await fs.readFile(file, "utf8")).split(" ").map(Number);
  }

  it("end with everything they started when cancelled", async () => {
    const space = await create();
    const file = path.join(tmp, "pids");
    const controller = new AbortController();
    const reason = new Error("cancelled");
    const running = assert.rejects(node(space, tree(file), { signal: controller.signal }), reason);
    const started = await pids(file);
    controller.abort(reason);
    await running;
    await until("all processes end", () => started.every((p) => !isRunning(p)));
  });

  it("end with the space, which is then deleted", async () => {
    const space = await create();
    const file = path.join(tmp, "pids");
    const running = node(space, `process.chdir(process.env.TEMP); fs.openSync("open", "w"); ${tree(file)}`);
    const started = await pids(file);
    assert.equal(await space.dispose(), true);
    assert.notEqual((await running).code, 0);
    await until("all processes end", () => started.every((p) => !isRunning(p)));
    assert.deepEqual(await spaces(), []);
    await assert.rejects(node(space, ""), /already ended/);
    assert.equal(await space.dispose(), true);
  });

  it("do not block when a child keeps the output open", async () => {
    const space = await create();
    const file = path.join(tmp, "pid");
    const script = `const c = require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "inherit", detached: true }); c.unref(); fs.writeFileSync(${JSON.stringify(file)}, String(c.pid)); process.exit(3)`;
    const start = Date.now();
    assert.deepEqual(await node(space, script), { code: 3 });
    assert.ok(Date.now() - start < 15_000);
    process.kill(Number(await fs.readFile(file, "utf8")));
  });

  it("Windows PowerShell 5.1 and cmd start in it", { skip: !windows }, async () => {
    const space = await create();
    const system = path.join(process.env.SystemRoot ?? "", "System32");
    let out = "";
    const io = { onOutput: (t: string) => void (out += t) };
    await run(space, { file: path.join(system, "WindowsPowerShell", "v1.0", "powershell.exe"), args: ["-NoProfile", "-Command", "[Console]::Out.Write((Get-ChildItem Env:).Name -join ',')"], cwd: project }, io);
    const known = new Set([...Object.keys(space.env), "PSModulePath", "PSExecutionPolicyPreference"].map((n) => n.toUpperCase()));
    assert.deepEqual(out.split(",").filter((n) => !known.has(n.toUpperCase())), []);
    out = "";
    await run(space, { file: path.join(system, "cmd.exe"), args: ["/d", "/c", "echo %USERPROFILE%"], cwd: project }, io);
    assert.equal(out.trim().toLowerCase().endsWith("\\home"), true, out);
  });
});

describe("a closed terminal", () => {
  it("still ends with the space while its process runs", async () => {
    const space = await create();
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", detached: !windows });
    const pid = child.pid ?? 0;
    space.track(pid);
    space.untrackWhenEnded(pid, 20);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(isRunning(pid), true);
    assert.equal(await space.dispose(), true);
    await until("process has ended", () => !isRunning(pid));
  });
});

describe("cleanLeftovers", () => {
  it("removes spaces of ended processes only", async () => {
    const mine = await create();
    const dead = deadPid();
    for (const name of [`${dead}-00000000`, "notes"]) await fs.mkdir(path.join(root, "spaces", name, "sub"), { recursive: true });
    await fs.mkdir(path.join(root, "trash", `${dead}-00000001`), { recursive: true });
    await fs.mkdir(path.join(root, "archives"));
    await fs.writeFile(path.join(root, "archives", `${dead}-00000002.part`), "x");
    assert.deepEqual(await cleanLeftovers(root, fast), { removed: [`${dead}-00000000`], left: [] });
    assert.deepEqual((await spaces()).sort(), [mine.id, "notes"].sort());
    assert.deepEqual([await fs.readdir(path.join(root, "trash")), await fs.readdir(path.join(root, "archives"))], [[], []]);
  });

  it("accepts a computer without any space", async () => assert.deepEqual(await cleanLeftovers(root, fast), { removed: [], left: [] }));

  it("reports what is still in use and removes it later", { skip: !windows && "only Windows locks the folder of a running process" }, async () => {
    const name = `${deadPid()}-00000000`;
    const folder = path.join(root, "spaces", name);
    await fs.mkdir(folder, { recursive: true });
    const child = spawn(process.execPath, ["-e", "console.log(1); setTimeout(() => {}, 60000)"], { cwd: folder });
    await new Promise((r) => child.stdout.once("data", r));
    assert.deepEqual(await cleanLeftovers(root, fast), { removed: [], left: [name] });
    child.kill();
    await new Promise((r) => child.once("exit", r));
    assert.deepEqual((await cleanLeftovers(root)).removed, [name]);
  });
});

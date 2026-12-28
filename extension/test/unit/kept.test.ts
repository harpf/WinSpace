import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { afterEach, beforeEach, describe, it } from "node:test";
import { CANCELLED, FAILED, main, type Io } from "../../src/cli/main.ts";
import { isRunning } from "../../src/core/delete.ts";
import { takeInventory } from "../../src/core/inventory.ts";
import { callKept, Keeper, listKept, readFrames, type KeptRequest } from "../../src/core/kept.ts";
import { createSpace } from "../../src/core/space.ts";
import { code } from "./expect.ts";

let tmp: string, project: string, root: string;
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
  [project, root] = [path.join(tmp, "project"), path.join(tmp, "root")];
  await fs.mkdir(project);
  await fs.writeFile(path.join(project, "winspace.yaml"), "version: 1\nname: x\n");
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

async function until(what: string, check: () => boolean | Promise<boolean>): Promise<void> {
  for (const end = Date.now() + 15_000; Date.now() < end; await new Promise((r) => setTimeout(r, 30))) if (await check()) return;
  throw new Error(`Timeout: ${what}`);
}

async function call(args: string[], more: Partial<Io> = {}) {
  const [out, err]: [Buffer[], Buffer[]] = [[], []];
  const [name = "", ...rest] = args;
  const result = await main([name, "--root", root, ...rest], {
    cwd: project, out: (t) => out.push(Buffer.from(t as string)), err: (t) => err.push(Buffer.from(t as string)), signal: new AbortController().signal,
    scripts: "", self: path.resolve(import.meta.dirname, "../../src/cli/index.ts"), version: "1.2.3", readRules: () => Promise.resolve({}), ...more,
  });
  return { code: result, out: Buffer.concat(out).toString("utf8"), err: Buffer.concat(err).toString("utf8") };
}
const node = (id: string, script: string, more?: Partial<Io>) => call(["exec", "--quiet", "--space", id, "--", process.execPath, "-e", script], more);

describe("a kept space", () => {
  it("serves several calls and ends on request", async () => {
    const started = await call(["start"]);
    assert.equal(started.code, 0, started.err);
    const id = started.out.trim();
    assert.match(id, /^\d+-[0-9a-f]{8}$/);
    assert.match(started.err, /Creating the space/);
    const owner = Number(id.split("-")[0]);
    try {
      const file = "require('path').join(process.env.TEMP ?? process.env.TMPDIR ?? process.env.WINSPACE, 'a.txt')";
      assert.deepEqual(await node(id, `require('fs').writeFileSync(${file}, 'München'); console.error('error'); process.exitCode = 7`), { code: 7, out: "", err: "error\n" });
      assert.deepEqual(await node(id, `process.stdout.write(require('fs').readFileSync(${file}, 'utf8') + '|' + process.cwd())`), { code: 0, out: `München|${project}`, err: "" });
      // Much input and output, and bytes that are no text
      const big = Buffer.alloc(3_000_000, "ä€");
      const echoed = await node(id, "process.stdin.pipe(process.stdout)", { stdin: () => Readable.from([big.subarray(0, 1_000_001), big.subarray(1_000_001)]) });
      assert.equal(echoed.out, big.toString("utf8"));
      const chunks: Buffer[] = [];
      await node(id, "process.stdout.write(Buffer.from([0, 255, 13, 10, 128]))", { out: (t) => chunks.push(t as Buffer) });
      assert.deepEqual([...Buffer.concat(chunks)], [0, 255, 13, 10, 128]);
      // Without any input, a program does not wait for it. An open input does not keep the call
      assert.equal((await node(id, "process.stdin.on('end', () => process.exit(5)).resume()")).code, 5);
      assert.equal((await node(id, "process.exit(6)", { stdin: () => new PassThrough() })).code, 6);

      const list = JSON.parse((await call(["list", "--json"])).out) as { version: number; spaces: { id: string; project: string; idleMinutes: number }[] };
      assert.deepEqual([list.version, list.spaces.map((s) => [s.id, s.project, s.idleMinutes])], [1, [[id, project, 30]]]);
      assert.match((await call(["list"])).out, new RegExp(`^${id} .*ends after 30 minutes`));
      assert.deepEqual((await takeInventory(root)).spaces.map((s) => [s.kept, s.owner, s.kind]), [[true, "other", "session"]]);

      const missing = await call(["exec", "--space", id, "missing-program"]);
      assert.deepEqual([missing.code, missing.err], [FAILED, "TOOL_NOT_AVAILABLE: The program \"missing-program\" does not exist in the space. Only tools from winspace.yaml and programs of Windows are available.\n"]);
      assert.match((await call(["run", "--space", id, "-c", "1"])).err, /CONFIG_INVALID: winspace\.yaml names no version of PowerShell/);

      // Two calls at the same time, one of them is cancelled
      const control = new AbortController();
      const pids: string[] = [];
      const wait = node(id, "console.log(process.pid); setInterval(() => {}, 1000)", { signal: control.signal, out: (t) => pids.push(String(t)) });
      await until("program runs", () => pids.length > 0);
      assert.equal((await node(id, "process.exit(3)")).code, 3);
      control.abort(new Error("Cancelled"));
      assert.equal((await wait).code, CANCELLED);
      await until("the program of a cancelled call ends", () => !isRunning(Number(pids[0])));

      await fs.appendFile(path.join(project, "winspace.yaml"), "env:\n  A: b\n");
      assert.match((await call(["exec", "--space", id, "--", process.execPath, "-e", "process.exit(process.env.A ? 1 : 0)"])).err, /^Note: winspace\.yaml or winspace\.lock has changed\. The space still has the state of its start\.\n$/);

      const running = node(id, "setInterval(() => {}, 1000)");
      await new Promise((r) => setTimeout(r, 500));
      assert.deepEqual(await call(["end", id]), { code: 0, out: "", err: "" });
      const interrupted = await running;
      assert.deepEqual([interrupted.code, /SPACE_NOT_FOUND/.test(interrupted.err)], [FAILED, true], interrupted.err);
      await until("the process in the background ends", () => !isRunning(owner));
      assert.deepEqual(await fs.readdir(path.join(root, "spaces")), []);
      for (const args of [["end", id], ["exec", "--space", id, "x"]]) assert.match((await call(args)).err, /SPACE_NOT_FOUND: There is no kept space/);
      assert.equal((await call(["list"])).out, "There are no kept spaces.\n");
    } finally {
      if (isRunning(owner)) process.kill(owner);
    }
  });

  it("says why a start failed, and leaves nothing behind when cancelled", async () => {
    await fs.writeFile(path.join(project, "winspace.yaml"), "version: 1\nname: x\ntools:\n  git: \"2.47.1\"\n");
    const failed = await call(["start", "--json"]);
    assert.deepEqual([failed.code, (JSON.parse(failed.out) as { error: { code: string } }).error.code], [FAILED, "NOT_SUPPORTED"]);
    await fs.writeFile(path.join(project, "winspace.yaml"), "version: 1\nname: x\n");
    const control = new AbortController();
    const start = call(["start"], { signal: control.signal });
    setTimeout(() => control.abort(new Error("Cancelled")), 20);
    assert.equal((await start).code, CANCELLED);
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(await listKept(root), []);
    assert.deepEqual(await fs.readdir(path.join(root, "spaces")).catch(() => []), []);
  });

  const keep = async (msPerMinute: number) => {
    const space = await createSpace(root, { kind: "session", project, tools: [], env: {} });
    const command = ({ program = [] }: KeptRequest) => Promise.resolve({ file: process.execPath, args: program, cwd: project });
    return { space, keeper: await Keeper.open(space, { idleMinutes: 1, msPerMinute, command }) };
  };
  const io = () => ({ stdout: () => undefined, stderr: () => undefined, note: () => undefined, signal: new AbortController().signal });

  it("ends by itself, but not during a call", async () => {
    const { space, keeper } = await keep(400);
    const began = performance.now();
    assert.equal(await callKept(root, space.id, { program: ["-e", "setTimeout(() => process.exit(4), 1000)"] }, io()), 4);
    assert.equal(space.disposed, false);
    await keeper.ended;
    assert.ok(performance.now() - began >= 1350);
    await assert.rejects(callKept(root, space.id, { program: [] }, io()), code("SPACE_NOT_FOUND"));
  });

  it("answers only calls that know the secret", async () => {
    const { space, keeper } = await keep(60_000);
    const { pipe } = JSON.parse(await fs.readFile(path.join(space.paths.root, "kept.json"), "utf8")) as { pipe: string };
    for (const text of ["{}", "x", JSON.stringify({ secret: "a".repeat(64), request: { program: ["-e", "0"] } })]) {
      const received = await new Promise<number>((resolve) => {
        const head = Buffer.from([1, 0, 0, 0, 0]);
        head.writeUInt32LE(text.length, 1);
        const socket = net.connect(pipe, () => socket.write(Buffer.concat([head, Buffer.from(text)])));
        let size = 0;
        socket.on("data", (d) => (size += d.length)).on("error", () => undefined).on("close", () => resolve(size));
      });
      assert.equal(received, 0);
    }
    await keeper.end();
  });

  it("reads frames however they are cut", async () => {
    const bytes = Buffer.from([2, 3, 0, 0, 0, 97, 98, 99, 3, 0, 0, 0, 0, 2, 1, 0, 0, 0, 100]);
    for (const size of [1, 2, 7, 19]) {
      const found: string[] = [];
      const parts = Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.subarray(i * size, (i + 1) * size));
      const stream = Readable.from(parts, { objectMode: false });
      readFrames(stream, (kind, content) => found.push(`${kind}${content.toString()}`));
      await new Promise((r) => stream.once("end", r));
      assert.deepEqual(found, ["2abc", "3", "2d"], String(size));
    }
  });
});

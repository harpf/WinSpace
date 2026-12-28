import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { prepareSpace } from "../../src/core/prepare.ts";
import { endUse, exclusive, overlaps, useProject, type UseOptions } from "../../src/core/projectUse.ts";
import { kindOf } from "../../src/core/removeTree.ts";
import { createSpace, type Space } from "../../src/core/space.ts";
import { code } from "./expect.ts";

let tmp: string, root: string, project: string, log: string[], spaces: Space[];
const modules = () => path.join(project, "node_modules");
const exists = async (file: string) => (await kindOf(file)) !== "missing";
const fill = async () => {
  await fs.mkdir(path.join(modules(), "a"), { recursive: true });
  await fs.writeFile(path.join(modules(), "a", "index.js"), "x");
};

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
  [root, project, log, spaces] = [path.join(tmp, "root"), path.join(tmp, "project"), [], []];
  await fs.mkdir(path.join(project, "sub"), { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: project });
  await fs.writeFile(path.join(project, ".gitignore"), "node_modules/\n.venv/\n");
  await fill();
});
afterEach(async () => {
  for (const space of spaces) await space.dispose();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
});

const create = async () => {
  const space = await createSpace(root, { kind: "session", project, tools: [], env: {} });
  spaces.push(space);
  return space;
};
const use = async (clean: string[], more: Partial<UseOptions> = {}, space?: Space) => {
  const mine = space ?? await create();
  const done = await useProject(root, mine, { project, profile: "", clean, setup: false, signal: new AbortController().signal, log: (t) => log.push(t), graceMs: 0, retry: { retries: 50, delayMs: 20 }, ...more });
  await done();
  return mine;
};

describe("clean with several spaces", () => {
  it("removes the folders at each start", async () => {
    const first = await use(["node_modules", ".venv"]);
    assert.deepEqual([await exists(modules()), log], [false, ["Removed from the project: node_modules"]]);
    await first.dispose();
    await fill();
    await use(["node_modules"]);
    assert.equal(await exists(modules()), false);
  });

  it("refuses while another space works in the project, and says which one", async () => {
    const other = await use([], { profile: "old" });
    await assert.rejects(use(["node_modules"]), code("CLEAN_REFUSED", /^"node_modules" cannot be cleaned.*profile "old".*"clean: \[\]".*Nothing was deleted\.$/));
    assert.ok(await exists(modules()));
    // Also if there is nothing to delete yet: the other space could just be creating it
    await assert.rejects(use([".venv"]), code("CLEAN_REFUSED"));
    await use([]);
    await Promise.all([other, ...spaces].map((s) => s.dispose()));
    await use(["node_modules"]);
    assert.equal(await exists(modules()), false);
  });

  it("waits a moment for a space that is just ending", async () => {
    const other = await use([]);
    setTimeout(() => void other.dispose(), 400);
    await use(["node_modules"], { graceMs: 10_000 });
    assert.equal(await exists(modules()), false);
    assert.ok(log.includes("Waiting for another space of this project"));
  });

  it("looks at projects inside and around this one, and at no others", async () => {
    await fs.mkdir(path.join(tmp, "elsewhere"));
    await use([], { project: path.join(tmp, "elsewhere") });
    const inside = await use([], { project: path.join(project, "sub") });
    await (await use(["node_modules"])).dispose();
    await assert.rejects(use(["sub/node_modules", "sub"]), code("CLEAN_REFUSED", /another space/));
    await inside.dispose();
    const around = await use([], { project: tmp });
    await assert.rejects(use(["node_modules"]), code("CLEAN_REFUSED", /another space/));
    await around.dispose();
  });

  it("ignores spaces whose process has ended", async () => {
    const child = spawn(process.execPath, ["-e", "0"]);
    await new Promise((r) => child.once("exit", r));
    const dead = path.join(root, "spaces", `${child.pid}-0a1b2c3d`);
    await fs.mkdir(dead, { recursive: true });
    await fs.copyFile(path.join((await use([])).paths.root, "project-use.json"), path.join(dead, "project-use.json"));
    await spaces[0]?.dispose();
    await use(["node_modules"]);
  });

  it("lets only one of several starts clean, the others wait for it", async () => {
    for (let i = 0; i < 3000; i++) await fs.writeFile(path.join(modules(), "a", `${i}.js`), "");
    const cleaning = use(["node_modules"]);
    while (!log.length && !(await exists(path.join(root, "spaces")))) await new Promise((r) => setImmediate(r));
    const results = await Promise.allSettled([cleaning, use(["node_modules"]), use(["node_modules"])]);
    assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected", "rejected"]);
    assert.equal(await exists(modules()), false);
  });

  it("does not let others wait for a space that failed or whose folder cannot be deleted", async () => {
    const soon = () => ({ signal: AbortSignal.timeout(5000) });
    await assert.rejects(use(["sub"]), code("CLEAN_REFUSED"));
    await use([], soon());
    // Ended, but files are in use, so the folder of the space stays
    const space = await create();
    await useProject(root, space, { project, profile: "", clean: [], setup: true, log: () => undefined, ...soon() });
    await endUse(space.paths.root);
    await use([], soon());
  });

  it("a space without clean starts only after the deletion", async () => {
    for (let i = 0; i < 3000; i++) await fs.writeFile(path.join(modules(), "a", `${i}.js`), "");
    const [one, two] = [await create(), await create()];
    const cleaning = use(["node_modules"], {}, one);
    while (!(await exists(path.join(one.paths.root, "project-use.json")))) await new Promise((r) => setImmediate(r));
    await use([], {}, two);
    assert.equal(await exists(modules()), false);
    await cleaning;
  });

  it("a space beside another one waits until its setup has ended", async () => {
    const options = { project, profile: "", clean: [], setup: true, signal: new AbortController().signal, log: (t: string) => log.push(t), graceMs: 0 };
    const done = await useProject(root, await create(), options);
    let ready = false;
    const beside = use([]).then(() => (ready = true));
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(ready, false);
    await done();
    await beside;
    await assert.rejects(use(["node_modules"], { setup: true }), code("CLEAN_REFUSED", /"clean: \[\]" and "setup: \[\]"/));
  });

  it("can be cancelled while it deletes, and leaves the rest of the project alone", async () => {
    for (let i = 0; i < 3000; i++) await fs.writeFile(path.join(modules(), "a", `${i}.js`), "");
    const control = new AbortController();
    const space = await create();
    const cleaning = assert.rejects(use(["node_modules"], { signal: control.signal }, space), /Cancelled/);
    while ((await fs.readdir(path.join(modules(), "a")).catch(() => [])).length > 2990) await new Promise((r) => setImmediate(r));
    control.abort(new Error("Cancelled"));
    await cleaning;
    assert.ok(await exists(path.join(project, ".gitignore")));
    await space.dispose();
    await use(["node_modules"]);
    assert.equal(await exists(modules()), false);
  });

  it("is a step of every start, but not of test runs", async () => {
    const yaml = path.join(project, "winspace.yaml");
    const prepare = (profile = "") => prepareSpace({ project, profile, root, scripts: "", http: new HttpClient(), readRules: () => Promise.resolve({}), log: (t) => log.push(t) }, { signal: new AbortController().signal, onStep: (s) => log.push(s) });
    await fs.writeFile(yaml, "version: 1\nname: x\nclean: [node_modules]\n");
    await fs.writeFile(path.join(project, "winspace.beside.yaml"), "version: 1\nclean: []\n");
    const { space } = await prepare();
    spaces.push(space);
    assert.equal(await exists(modules()), false);
    assert.ok(log.includes("Cleaning the project"));
    await fill();
    spaces.push((await prepare("beside")).space);
    assert.ok(await exists(modules()));
    for (const s of spaces) await s.dispose();
    await fs.writeFile(yaml, "version: 1\nname: x\nclean: [sub]\n");
    await assert.rejects(prepare(), code("CLEAN_REFUSED", /does not ignore|tracked/));
    assert.deepEqual(await fs.readdir(path.join(root, "spaces")), [], "no space stays after a refusal");
  });
});

describe("exclusive", () => {
  it("runs one action at a time, also after an error", async () => {
    await fs.mkdir(root);
    const signal = new AbortController().signal;
    let [running, most] = [0, 0];
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => exclusive(root, signal, async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 15));
      running--;
      if (i === 2) throw new Error("x");
    })));
    assert.deepEqual([most, results.filter((r) => r.status === "rejected").length], [1, 1]);
  });

  it("is free again when a process was killed, and gives up after a while", async () => {
    await fs.mkdir(root);
    const source = `import { exclusive } from ${JSON.stringify(new URL("../../src/core/projectUse.ts", import.meta.url).href)};
      await exclusive(process.argv[2], new AbortController().signal, () => { console.log("has it"); return new Promise((r) => setTimeout(r, 60000)); });`;
    const file = path.join(tmp, "holder.mts");
    await fs.writeFile(file, source);
    const holder = spawn(process.execPath, [file, root], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((r) => holder.stdout.once("data", r));
    const signal = new AbortController().signal;
    await assert.rejects(exclusive(root, signal, () => Promise.resolve(), 200), code("SPACE_BUSY"));
    holder.kill("SIGKILL");
    assert.equal(await exclusive(root, signal, () => Promise.resolve(1), 10_000), 1);
  });

  it("knows which folders touch each other", () => {
    const p = (s: string) => path.join(tmp, ...s.split("/"));
    for (const [a, b, expected] of [["a", "a", true], ["a", "a/b", true], ["a/b", "a", true], ["a", "ab", false], ["a/b", "a/c", false], ["a", "a/..b", true]] as const) assert.equal(overlaps(p(a), p(b)), expected, `${a} ${b}`);
  });
});

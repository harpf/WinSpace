import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { supportedNodes } from "../../src/core/node.ts";
import { prepareSpace, type Prepared } from "../../src/core/prepare.ts";
import { runTask } from "../../src/core/tasks.ts";

const example = path.resolve(import.meta.dirname, "../../../examples/node-app");
const scripts = path.resolve(import.meta.dirname, "../../scripts");
const signal = new AbortController().signal;

it("examples/node-app passes with its lock file, and everything of Node stays in the space", { skip: process.platform !== "win32" }, async () => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
  const project = path.join(tmp, "node-app");
  const log: string[] = [];
  const prepare = (locked: boolean, profile = "") => prepareSpace({ project, profile, root: path.join(tmp, "root"), scripts, http: new HttpClient(), readRules: () => Promise.resolve({}), log: (t) => log.push(t), locked }, { signal, onStep: () => undefined });
  const run = async ({ space }: Prepared, command: string) => {
    let output = "";
    const code = await runTask(space, project, command, { signal, write: (t) => (output += t) });
    return { code, output: output.replaceAll("\r\n", "\n").trim() };
  };
  const globals = path.join(process.env.APPDATA ?? homedir(), "npm");
  const before = await fs.readdir(globals).catch(() => []);
  try {
    // Without what an earlier run in the repository has left
    await fs.cp(example, project, { recursive: true, filter: (f) => !/[\\/](node_modules|dist)$/.test(f) });
    execFileSync("git", ["init", "-q"], { cwd: project });
    const first = await prepare(false);
    try {
      const { config, space } = first;
      for (const [name, command] of Object.entries(config.tasks)) assert.equal((await run(first, command)).code, 0, name);
      assert.match((await run(first, "npm test")).output, /pass 2\b/);
      assert.match((await run(first, "npm start --silent -- Zoë")).output, /^Good \w+, Zoë!$/);
      assert.equal((await run(first, "node --version")).output, `v${config.tools.node ?? ""}`);
      assert.deepEqual((await run(first, "where node")).output.split("\n"), [path.join(space.paths.tools, "node", "node.exe")]);
      for (const setting of ["cache", "prefix", "userconfig", "globalconfig"]) {
        const { output } = await run(first, `npm config get ${setting}`);
        assert.ok(output.toLowerCase().startsWith(space.paths.root.toLowerCase()), `${setting}: ${output}`);
      }
      assert.equal((await run(first, "npm install --global --no-fund --no-audit semver@7.7.2 && semver 1.2.3")).output.split("\n").at(-1), "1.2.3");
      assert.deepEqual(await fs.readdir(globals).catch(() => []), before);
      const written = (await fs.readFile(path.join(project, "winspace.lock"), "utf8")).replaceAll("\r\n", "\n");
      const expected = (await fs.readFile(path.join(example, "winspace.lock"), "utf8").catch(() => "missing")).replaceAll("\r\n", "\n");
      assert.equal(expected, written, `winspace.lock should be:\n${written}`);
    } finally {
      await first.space.dispose({ retries: 20, delayMs: 100 });
    }

    // The second start removes the old packages and needs only the lock file
    await fs.writeFile(path.join(project, "node_modules", "old.txt"), "x");
    const second = await prepare(true);
    try {
      await assert.rejects(fs.access(path.join(project, "node_modules", "old.txt")));
      assert.notEqual((await run(second, "semver 1.2.3")).code, 0, "global packages end with their space");
      assert.equal((await run(second, "npm test")).code, 0);
    } finally {
      await second.space.dispose({ retries: 20, delayMs: 100 });
    }
    console.log(`::notice title=node-app::${log.filter((l) => /: \d+\.\d s$/.test(l)).join(", ")}`);

    // A project without Node gets nothing of it
    log.length = 0;
    await fs.writeFile(path.join(project, "winspace.plain.yaml"), "version: 1\ntools:\n  node:\nclean: []\nsetup: []\n");
    const plain = await prepare(false, "plain");
    try {
      assert.notEqual((await run(plain, "where node npm")).code, 0);
      assert.deepEqual(await fs.readdir(plain.space.paths.tools), []);
      assert.ok(!log.some((l) => l.includes("Node")), log.join("\n"));
    } finally {
      await plain.space.dispose({ retries: 20, delayMs: 100 });
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
  }
});

it("nodejs.org names versions with long-term support", async () => {
  const versions = await supportedNodes(new HttpClient());
  assert.equal(versions.length, 3);
  console.log(`::notice title=Node::${versions.join(", ")}`);
});

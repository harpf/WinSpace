import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { prepareSpace, type Prepared } from "../../src/core/prepare.ts";
import { supportedPythons } from "../../src/core/python.ts";
import { runTask } from "../../src/core/tasks.ts";

const example = path.resolve(import.meta.dirname, "../../../examples/python-app");
const scripts = path.resolve(import.meta.dirname, "../../scripts");
const signal = new AbortController().signal;

it("examples/python-app passes with its lock file, and everything of Python stays in the space", { skip: process.platform !== "win32" }, async () => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
  const project = path.join(tmp, "python-app");
  const log: string[] = [];
  const prepare = (locked: boolean, profile = "") => prepareSpace({ project, profile, root: path.join(tmp, "root"), scripts, http: new HttpClient(), readRules: () => Promise.resolve({}), log: (t) => log.push(t), locked }, { signal, onStep: () => undefined });
  const run = async ({ space }: Prepared, command: string) => {
    let output = "";
    const code = await runTask(space, project, command, { signal, write: (t) => (output += t) });
    return { code, output: output.replaceAll("\r\n", "\n").trim() };
  };
  try {
    await fs.cp(example, project, { recursive: true, filter: (f) => !/[\\/](\.venv|__pycache__)$/.test(f) });
    execFileSync("git", ["init", "-q"], { cwd: project });
    const first = await prepare(false);
    try {
      const { config, space } = first;
      for (const [name, command] of Object.entries(config.tasks)) {
        const { code, output } = await run(first, command);
        assert.equal(code, 0, `${name}: ${output}`);
        if (name === "test") assert.match(output, /Ran 2 tests[^]*OK/);
        else assert.match(output, /Größe/);
      }
      assert.equal((await run(first, "python --version")).output, `Python ${config.tools.python ?? ""}`);
      const own = path.join(space.paths.tools, "python", "python.exe");
      assert.deepEqual((await run(first, "where python")).output.split("\n").map((l) => l.toLowerCase()), [path.join(project, ".venv", "Scripts", "python.exe"), own].map((l) => l.toLowerCase()));
      // Neither the registry nor the profile of the user adds a folder of the computer
      for (const python of ["python", `"${own}"`]) {
        const { output } = await run(first, `${python} -c "import json, sys, site; print(json.dumps([sys.path, site.getusersitepackages(), sys.prefix]))"`);
        const [paths, user, prefix] = JSON.parse(output) as [string[], string, string];
        for (const p of [...paths, user, prefix].filter(Boolean)) assert.ok([space.paths.root, project].some((f) => p.toLowerCase().startsWith(f.toLowerCase())), p);
      }
      assert.match((await run(first, "python -m pip cache dir")).output.toLowerCase(), new RegExp(path.basename(space.paths.root)));
      const outside = await run(first, `"${own}" -m pip install six==1.17.0`);
      assert.notEqual(outside.code, 0);
      assert.match(outside.output, /virtual ?env/i);
      console.log(`::notice title=py launcher::${(await run(first, "where py")).output || "none"}`);
      const written = (await fs.readFile(path.join(project, "winspace.lock"), "utf8")).replaceAll("\r\n", "\n");
      const expected = (await fs.readFile(path.join(example, "winspace.lock"), "utf8").catch(() => "missing")).replaceAll("\r\n", "\n");
      assert.equal(expected, written, `winspace.lock should be:\n${written}`);
    } finally {
      await first.space.dispose({ retries: 20, delayMs: 100 });
    }

    // The old .venv points to a Python that no longer exists. It is made again
    const second = await prepare(true);
    try {
      assert.equal((await run(second, "python -m unittest")).code, 0);
    } finally {
      await second.space.dispose({ retries: 20, delayMs: 100 });
    }
    console.log(`::notice title=python-app::${log.filter((l) => /: \d+\.\d s$/.test(l)).join(", ")}`);

    log.length = 0;
    await fs.rm(path.join(project, ".venv"), { recursive: true, maxRetries: 20 });
    await fs.writeFile(path.join(project, "winspace.plain.yaml"), "version: 1\ntools:\n  python:\nclean: []\nsetup: []\n");
    const plain = await prepare(false, "plain");
    try {
      assert.notEqual((await run(plain, "where python")).code, 0);
      assert.deepEqual(await fs.readdir(plain.space.paths.tools), []);
      assert.ok(!log.some((l) => l.includes("Python")), log.join("\n"));
    } finally {
      await plain.space.dispose({ retries: 20, delayMs: 100 });
    }
  } catch (e) {
    console.log(log.join("\n"));
    throw e;
  } finally {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
  }
});

it("python.org names the newest versions", async () => {
  const versions = await supportedPythons(new HttpClient());
  assert.equal(versions.length, 3);
  console.log(`::notice title=Python::${versions.join(", ")}`);
});

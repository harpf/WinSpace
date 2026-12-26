import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { extendLock, readLock, writeLock } from "../../src/core/lock.ts";
import { copyModule } from "../../src/core/moduleCopy.ts";
import { classifyModules, describeModules, outsideWarning } from "../../src/core/loadedModules.ts";
import { parseReport, runPester } from "../../src/core/pester.ts";
import { createSpace } from "../../src/core/space.ts";
import { code } from "./expect.ts";

let tmp: string, root: string, project: string;
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "win space ä-")));
  [root, project] = [path.join(tmp, "root"), path.join(tmp, "my project")];
  await fs.mkdir(path.join(project, "App", "Public"), { recursive: true });
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

describe("copyModule", () => {
  const create = () => createSpace(root, { kind: "test", project, tools: [], env: {} });

  it("copies the folder of the module without links and large folders", async () => {
    for (const f of ["App.psd1", "App.psm1", "Public/Get-App.ps1"]) await fs.writeFile(path.join(project, "App", f), f);
    for (const d of [".git", "node_modules"]) await fs.mkdir(path.join(project, "App", d));
    const secret = path.join(tmp, "elsewhere");
    await fs.mkdir(secret);
    await fs.symlink(secret, path.join(project, "App", "link"), "junction");
    const space = await create();
    const log: string[] = [];
    const target = await copyModule(space, "App/App.psd1", { log: (t) => log.push(t) });
    assert.equal(target, path.join(space.paths.modules, "App"));
    assert.deepEqual((await fs.readdir(target)).sort(), ["App.psd1", "App.psm1", "Public"]);
    assert.deepEqual(await fs.readdir(path.join(target, "Public")), ["Get-App.ps1"]);
    assert.match(log.join(), /link is a link/);
    await space.dispose();
  });

  it("refuses a missing module and a name that is taken", async () => {
    const space = await create();
    await assert.rejects(copyModule(space, "App/App.psd1"), code("MODULE_INVALID", /does not exist/));
    await fs.writeFile(path.join(project, "App", "App.psd1"), "");
    await fs.mkdir(path.join(space.paths.modules, "App"));
    await assert.rejects(copyModule(space, "App/App.psd1"), code("MODULE_CONFLICT"));
    await space.dispose();
  });
});

describe("report of Pester", () => {
  const raw = { file: "a", line: 3, name: "x", result: "Passed", duration: 1.5, message: "", errorLine: 0 };
  it("is translated", () => {
    const { tests, errors } = parseReport(`\uFEFF${JSON.stringify({
      error: null, errors: [{ file: "a", message: "m" }],
      tests: [raw, { ...raw, result: "Failed", message: "bad", errorLine: 4 }, { ...raw, result: "Inconclusive" }],
    })}`);
    assert.deepEqual(tests, [
      { file: "a", line: 3, name: "x", result: "passed", milliseconds: 1.5 },
      { file: "a", line: 3, name: "x", result: "failed", milliseconds: 1.5, message: "bad", failedAt: 4 },
      { file: "a", line: 3, name: "x", result: "skipped", milliseconds: 1.5 },
    ]);
    assert.equal(errors.length, 1);
  });
  it("can contain an error of the whole run", () => assert.throws(() => parseReport('{"error":"no Pester","tests":[],"errors":[]}'), code("TEST_RUN_FAILED", /no Pester/)));
});

it("loaded modules are sorted by where they come from", async () => {
  const space = await createSpace(root, { kind: "test", project, tools: [], env: {} });
  const windows = path.join(tmp, "Windows");
  const foreign = path.join(tmp, "Program Files", "Foreign");
  await fs.mkdir(foreign, { recursive: true });
  await fs.writeFile(path.join(foreign, "Foreign.psm1"), "");
  // A link in the space does not make it a module of the space
  await fs.symlink(foreign, path.join(space.paths.modules, "Linked"), "junction");
  const module = (name: string, file: string, nested = false) => ({ name, version: "1.0", path: file, nested });
  const modules = await classifyModules([
    module("Pester", path.join(space.paths.modules, "Pester", "Pester.psm1")),
    module("Pester", path.join(space.paths.modules, "Pester", "part.psm1"), true),
    module("Deep", path.join(space.paths.modules, "Deep", "Deep.psm1"), true),
    module("Storage", path.join(windows, "System32", "WindowsPowerShell", "v1.0", "Modules", "Storage", "Storage.psd1")),
    module("Commands", path.join(windows, "Microsoft.NET", "assembly", "a.dll"), true),
    module("Seven", path.join(space.paths.root, "tools", "powershell7", "Modules", "Seven", "Seven.psd1")),
    module("Helpers", path.join(project, "tests", "Helpers.psm1")),
    module("Linked", path.join(space.paths.modules, "Linked", "Foreign.psm1")),
    module("Sibling", path.join(`${project} 2`, "Sibling.psm1")),
  ], space, windows);
  assert.deepEqual(modules.map((m) => `${m.name} ${m.origin}`), ["Deep space", "Helpers project", "Linked outside", "Pester space", "Seven system", "Sibling outside", "Storage system"]);
  assert.ok(outsideWarning(modules)?.includes(path.join(foreign, "Foreign.psm1")));
  assert.equal(outsideWarning(modules.filter((m) => m.origin !== "outside")), undefined);
  assert.equal(describeModules(modules).length, 7);
  assert.equal(await space.dispose(), true);
  await fs.access(path.join(foreign, "Foreign.psm1"));
});

it("tests without Pester in winspace.yaml are refused with a hint", async () => {
  await fs.writeFile(path.join(project, "winspace.yaml"), "version: 1\nname: x\ntools:\n  powershell: [\"5.1\"]\n");
  const run = runPester({ project, profile: "", root, scripts: "", http: new HttpClient(), readRules: () => Promise.resolve({}), log: () => undefined, version: "5.1", files: [] },
    { signal: new AbortController().signal, onOutput: () => undefined, onStep: () => undefined });
  await assert.rejects(run, code("MODULE_NOT_LISTED", /Pester: "6\.3\.0"/));
});

it("extendLock keeps entries that a test run does not use", async () => {
  const entry = (version: string) => ({ version, url: `https://example.com/${version}`, sha256: "a".repeat(64) });
  await writeLock(project, { tools: { powershell: entry("7.6.11") }, powershellModules: {} });
  assert.equal(await extendLock(project, { tools: {}, powershellModules: { Pester: entry("6.3.0") } }), true);
  assert.equal(await extendLock(project, { tools: {}, powershellModules: { Pester: entry("6.3.0") } }), false);
  assert.deepEqual(await readLock(project), { tools: { powershell: entry("7.6.11") }, powershellModules: { Pester: entry("6.3.0") } });
});

import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { extendLock, readLock, writeLock } from "../../src/core/lock.ts";
import { copyModule } from "../../src/core/moduleCopy.ts";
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
  const raw = { file: "a", line: 3, name: "x", result: "Passed", duration: 1.5, message: "", errorFile: "", errorLine: 0 };
  it("is translated", () => {
    const { tests, errors } = parseReport(`\uFEFF${JSON.stringify({
      error: null, errors: [{ file: "a", message: "m" }],
      tests: [raw, { ...raw, line: 0, result: "Failed", message: "bad", errorFile: "a", errorLine: 4 }, { ...raw, result: "Pending" }],
    })}`);
    assert.deepEqual(tests, [
      { file: "a", line: 3, name: "x", result: "passed", milliseconds: 1.5 },
      { file: "a", name: "x", result: "failed", milliseconds: 1.5, message: "bad", failedAt: { file: "a", line: 4 } },
      { file: "a", line: 3, name: "x", result: "skipped", milliseconds: 1.5 },
    ]);
    assert.equal(errors.length, 1);
  });
  it("can contain an error of the whole run", () => assert.throws(() => parseReport('{"error":"no Pester","tests":[],"errors":[]}'), code("TEST_RUN_FAILED", /no Pester/)));
});

it("tests without Pester in winspace.yaml are refused with a hint", async () => {
  await fs.writeFile(path.join(project, "winspace.yaml"), "version: 1\nname: x\ntools:\n  powershell: [\"5.1\"]\n");
  const run = runPester({ project, profile: "", root, scripts: "", http: new HttpClient(), log: () => undefined, version: "5.1", files: [] },
    { signal: new AbortController().signal, onOutput: () => undefined, onStep: () => undefined });
  await assert.rejects(run, code("MODULE_NOT_LISTED", /Pester: "5\.7\.1"/));
});

it("extendLock keeps entries that a test run does not use", async () => {
  const entry = (version: string) => ({ version, url: `https://example.com/${version}`, sha256: "a".repeat(64) });
  await writeLock(project, { tools: { powershell: entry("7.6.11") }, powershellModules: {} });
  assert.equal(await extendLock(project, { tools: {}, powershellModules: { Pester: entry("5.7.1") } }), true);
  assert.equal(await extendLock(project, { tools: {}, powershellModules: { Pester: entry("5.7.1") } }), false);
  assert.deepEqual(await readLock(project), { tools: { powershell: entry("7.6.11") }, powershellModules: { Pester: entry("5.7.1") } });
});

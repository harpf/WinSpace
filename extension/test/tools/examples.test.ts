import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { lockFile } from "../../src/core/lock.ts";
import { runPester } from "../../src/core/pester.ts";

const examples = path.resolve(import.meta.dirname, "../../../examples");
const scripts = path.resolve(import.meta.dirname, "../../scripts");
const skip = process.platform !== "win32";

async function withCopy(name: string, use: (project: string, test: (profile: string, version: string) => ReturnType<typeof runPester>) => Promise<void>) {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
  try {
    const project = path.join(tmp, name);
    await fs.cp(path.join(examples, name), project, { recursive: true });
    const files = (await fs.readdir(path.join(project, "tests"))).map((f) => path.join(project, "tests", f));
    await use(project, (profile, version) => runPester({ project, profile, root: path.join(tmp, "root"), scripts, http: new HttpClient(), readRules: () => Promise.resolve({}), log: console.log, version, files },
      { signal: new AbortController().signal, onOutput: (t) => process.stdout.write(t), onStep: () => undefined }));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
  }
}

it("examples/powershell-module passes in both profiles and versions with its lock files", { skip }, () => withCopy("powershell-module", async (project, test) => {
  for (const profile of ["", "minimal"]) {
    for (const version of ["5.1", "7.6.11"]) {
      const report = await test(profile, version);
      assert.deepEqual([report.errors, report.tests.filter((t) => t.result !== "passed"), report.tests.length], [[], [], 10], `${profile} ${version}`);
      assert.deepEqual(report.modules.filter((m) => m.origin === "outside"), []);
      assert.ok(report.modules.some((m) => m.name === "SettingsFile" && m.origin === "space"));
    }
  }
  const text = async (folder: string, profile: string) => (await fs.readFile(path.join(folder, lockFile(profile)), "utf8").catch(() => "missing")).replaceAll("\r\n", "\n");
  for (const profile of ["", "minimal"]) {
    const written = await text(project, profile);
    assert.equal(await text(path.join(examples, "powershell-module"), profile), written, `${lockFile(profile)} should be:\n${written}`);
  }
}));

it("the mistake described in examples/powershell-module fails only in 5.1", { skip }, () => withCopy("powershell-module", async (project, test) => {
  const file = path.join(project, "SettingsFile", "SettingsFile.psm1");
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replaceAll(" -Encoding UTF8 -ErrorAction", " -ErrorAction"));
  const failed = async (version: string) => (await test("", version)).tests.filter((t) => t.result === "failed").map((t) => t.name);
  assert.deepEqual(await failed("7.6.11"), []);
  assert.ok((await failed("5.1")).includes("Get-Setting.reads umlauts in every version of PowerShell"));
}));

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { runPester } from "../../src/core/pester.ts";
import { canSetRules } from "../registry.ts";

const example = path.resolve(import.meta.dirname, "../../../examples/powershell-module");
const scripts = path.resolve(import.meta.dirname, "../../scripts");

// See P36 in docs/problems.md. The collision is rare: this test has also passed without the solution.
it("the first test runs on a computer can start at the same time", { skip: !canSetRules }, async () => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws-")));
  try {
    const project = path.join(tmp, "project");
    await fs.cp(example, project, { recursive: true });
    const test = () => runPester({ project, profile: "", root: path.join(tmp, "root"), scripts, http: new HttpClient(), readRules: () => Promise.resolve({}), log: () => undefined, version: "5.1", files: [path.join(project, "tests", "SettingsFile.Tests.ps1")] },
      { signal: new AbortController().signal, onOutput: () => undefined, onStep: () => undefined });
    await test(); // loads Pester into the store
    const problems: string[] = [];
    for (let round = 0; round < 4; round++) {
      execFileSync("reg", ["delete", "HKCU\\Software\\Pester", "/f"], { stdio: "ignore" });
      for (const report of await Promise.all(Array.from({ length: 6 }, test))) {
        problems.push(...report.errors.map((e) => `${round}: ${JSON.stringify(e).slice(0, 300)}`));
        if (report.tests.length !== 10) problems.push(`${round}: ${report.tests.length} tests`);
      }
    }
    assert.deepEqual(problems, []);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
  }
});

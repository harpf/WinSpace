import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { suggest, type Sources } from "../../src/core/assist.ts";
import { parseConfig, parseProfile } from "../../src/core/config.ts";
import { applyForm, readForm } from "../../src/core/form.ts";
import type { FormPath } from "../../src/core/formTypes.ts";
import { extendLock, extendMatrix, formatLock, lockFor, parseLock, readLock, replaceLock, type LockEntries } from "../../src/core/lock.ts";
import { applyCombination, combinationsOf } from "../../src/core/matrix.ts";
import { problemsOf } from "../../src/core/rules.ts";
import { code } from "./expect.ts";

const usual = `version: 1
name: x
tools:
  powershell: ["5.1", "7.6.11"]
powershell:
  dependencies:
    Pester: "6.3.0"
    Tools: "2.1.0"
`;
const text = `${usual}  testMatrix:
    powershell: ["5.1", "7.6.11", "7.7.0"]
    dependencies:
      tools: ["1.1.0", "2.1.0"]
`;
const read = (t: string, base?: string) => {
  const { config, problems } = base === undefined ? parseConfig(t) : parseProfile(t, base);
  assert.ok(config, JSON.stringify(problems));
  return config;
};
const wrong = (t: string) => parseConfig(t).problems.map((p) => p.message).join("\n");

describe("test matrix", () => {
  it("is one run per version of PowerShell without the setting", () => {
    assert.deepEqual(combinationsOf(read(usual)), ["5.1", "7.6.11"].map((v) => ({ id: v, label: `PowerShell ${v}`, powershell: v, modules: {}, usual: true })));
  });

  it("combines everything, with the names of the modules as under dependencies", () => {
    const all = combinationsOf(read(text));
    assert.deepEqual(all.map((c) => c.id), ["5.1, Tools 1.1.0", "5.1, Tools 2.1.0", "7.6.11, Tools 1.1.0", "7.6.11, Tools 2.1.0", "7.7.0, Tools 1.1.0", "7.7.0, Tools 2.1.0"]);
    assert.deepEqual(all.filter((c) => c.usual).map((c) => c.id), ["5.1, Tools 2.1.0", "7.6.11, Tools 2.1.0"]);
    const config = read(text);
    const applied = all.map((c) => applyCombination(config, c)).map((c) => [c.tools.powershell.join(), c.powershell.dependencies.map((d) => d.version).join()]);
    assert.deepEqual(applied[0], ["5.1,7.6.11", "6.3.0,1.1.0"]);
    assert.deepEqual(applied[5], ["5.1,7.7.0", "6.3.0,2.1.0"]);
    assert.deepEqual(config.tools.powershell, ["5.1", "7.6.11"]);
  });

  it("reports mistakes", () => {
    const matrix = (lines: string) => `${usual}  testMatrix:${lines}\n`;
    assert.equal(combinationsOf(read(matrix(" {}"))).length, 2);
    assert.match(wrong(matrix("\n    dependencies: { Other: [\"1.0\"] }")), /"Other" is not listed under "powershell\.dependencies"/);
    assert.match(wrong(matrix("\n    dependencies: { Pester: [\"5.7.1\"] }")), /supports only Pester 6/);
    assert.match(wrong(matrix("\n    dependencies: { Tools: [] }")), /must not be empty/);
    assert.match(wrong(matrix("\n    powershell: [\"7.6\"]")), /exact version/);
    assert.match(wrong(matrix(`\n    dependencies: { Tools: [${Array.from({ length: 26 }, (_, i) => `"1.${i}"`).join()}] }`)), /has 52 combinations, but at most 50/);
    assert.match(wrong(usual.replace("\"7.6.11\"]", "\"7.6.11\", \"7.7.0\"]")), /use "powershell\.testMatrix"/);
    assert.match(problemsOf(text.replace("7.7.0", "7.4.0"), undefined, { minimumPowerShell: "7.6.0" }).map((p) => `${p.start.line} ${p.message}`).join(), /^9 PowerShell 7\.4\.0 is too old/);
  });

  it("can be changed entry by entry in a profile", () => {
    const profile = (lines: string) => combinationsOf(read(`version: 1\npowershell:\n${lines}`, text)).map((c) => c.id);
    assert.deepEqual(profile("  testMatrix:\n    powershell: [\"5.1\"]\n"), ["5.1, Tools 1.1.0", "5.1, Tools 2.1.0"]);
    assert.deepEqual(profile("  testMatrix:\n    dependencies:\n      Tools:\n"), ["5.1", "7.6.11", "7.7.0"]);
    assert.deepEqual(profile("  testMatrix:\n"), ["5.1", "7.6.11"]);
    assert.deepEqual(profile("  testMatrix:\n    powershell: [\"5.1\"]\n    dependencies:\n      Pester: [\"6.2.0\"]\n").length, 2);
  });

  it("keeps only differences in the lock file", async () => {
    const project = await fs.mkdtemp(path.join(tmpdir(), "ws-"));
    try {
      const e = (version: string) => ({ version, url: `https://x/${version}`, sha256: "a".repeat(64) });
      const ids = ["7.7.0, Tools 1.1.0", "5.1, Tools 1.1.0"];
      const run = (entries: LockEntries, id = ids[0] ?? "") => extendMatrix(project, id, entries, "", ids, (n) => n === "Pester");
      const special = { tools: { powershell: e("7.7.0") }, powershellModules: { Pester: e("6.3.0"), Tools: e("1.1.0"), Old: e("1.0.0") } };
      assert.equal(await run(special), true);
      assert.equal(await run(special), false);
      const common = { tools: { powershell: e("7.6.11") }, powershellModules: { Pester: e("6.3.0"), Tools: e("2.1.0") } };
      assert.equal(await replaceLock(project, common, "", ids), true);
      const lock = await readLock(project);
      assert.deepEqual(lock, { ...common, testMatrix: { "7.7.0, Tools 1.1.0": { tools: { powershell: e("7.7.0") }, powershellModules: { Old: e("1.0.0"), Tools: e("1.1.0") } } } });
      assert.deepEqual(lockFor(lock, ids[0] ?? ""), special);
      assert.deepEqual(lockFor(lock, "other"), common);
      assert.deepEqual(parseLock(formatLock(lock)), lock);
      // A test in the usual versions keeps the other entries, a session without the matrix removes them
      assert.equal(await extendLock(project, common, "", ids), false);
      assert.equal(await replaceLock(project, common, "", []), true);
      assert.equal(await fs.readFile(path.join(project, "winspace.lock"), "utf8"), formatLock(common));
      assert.throws(() => parseLock("{\"version\":1,\"testMatrix\":{\"a\":1}}"), code("LOCK_INVALID", /"a" is not a group/));
    } finally {
      await fs.rm(project, { recursive: true, force: true });
    }
  });

  it("can be changed in the form", () => {
    const shown = (t: string, base?: string) => readForm(t, { file: "x", ...(base !== undefined && { base }) });
    assert.deepEqual(shown(text).matrix.modules.map((m) => [m.name, m.versions.value]), [["Pester", []], ["Tools", ["1.1.0", "2.1.0"]]]);
    assert.deepEqual(shown(text).others, []);
    const [ps, tools]: [FormPath, FormPath] = [["powershell", "testMatrix", "powershell"], ["powershell", "testMatrix", "dependencies", "Tools"]];
    const one = applyForm(usual, { op: "set", path: ps, value: ["5.1", "7.7.0"] });
    assert.equal(one, `${usual}  testMatrix:\n    powershell: ["5.1", "7.7.0"]\n`);
    const two = applyForm(one, { op: "set", path: tools, value: ["1.1.0"] });
    assert.deepEqual(combinationsOf(read(two)).map((c) => c.id), ["5.1, Tools 1.1.0", "7.7.0, Tools 1.1.0"]);
    // Empty groups disappear with their last entry
    assert.equal(applyForm(applyForm(two, { op: "set", path: tools, value: [] }), { op: "set", path: ps, value: [] }), usual);
    assert.throws(() => applyForm(usual, { op: "set", path: ps, value: ["7"] }), code("CONFIG_INVALID", /exact version/));
    const profile = applyForm("version: 1\n", { op: "set", path: ps, value: [] }, text);
    assert.equal(shown(profile, text).matrix.powershell.origin, "removed");
    assert.equal(combinationsOf(read(profile, text)).length, 4);
  });

  it("is completed without sending internal names to the Gallery", async () => {
    const asked: string[] = [];
    const none = () => Promise.resolve([]);
    const sources: Sources = { pythonVersions: () => Promise.resolve([]), gitVersions: () => Promise.resolve([]), nodeVersions: () => Promise.resolve([]), powershellVersions: () => Promise.resolve(["7.6.11"]), moduleVersions: (n) => (asked.push(n), Promise.resolve(["9.0"])), searchModules: none, manifests: none, systemModules: none };
    const at = async (lines: string) => {
      const t = `${usual}    Inner: { version: "1.0", path: ../Inner }\n  testMatrix:\n${lines}`;
      const all = t.split("\n");
      return (await suggest({ text: t, line: all.length - 1, column: all.at(-1)?.length ?? 0 }, sources))?.suggestions.map((s) => s.insert);
    };
    assert.deepEqual(await at("    powershell: "), ["[\"5.1\"]", "[\"7.6.11\"]"]);
    assert.deepEqual(await at("    dependencies:\n      "), ["Pester: [\"$0\"]", "Tools: [\"$0\"]", "Inner: [\"$0\"]"]);
    assert.deepEqual(await at("    dependencies:\n      Tools: "), ["[\"9.0\"]"]);
    assert.deepEqual(await at("    dependencies:\n      Inner: "), []);
    assert.deepEqual(asked, ["Tools"]);
  });
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Ajv } from "ajv";
import { parse } from "yaml";
import { parseConfig, parseProfile } from "../../src/core/config.ts";
import { deleteDraft } from "../../src/core/delete.ts";
import { emptyLock, readLock, writeLock } from "../../src/core/lock.ts";
import { BASE, createFile, forgetProject, isProfileName, listProfiles, listProjects, listTemplates, loadConfig, newProfileText, profileFile, profileOf, readTemplate, rememberProject, saveTemplate, useTemplate } from "../../src/core/profiles.ts";
import { profileSchema } from "../../src/core/profileSchema.ts";
import { code } from "./expect.ts";

const base = `version: 1
name: demo
tools:
  powershell: ["5.1", "7.6.11"]
powershell:
  module: App/App.psd1
  repositories:
    company: https://example.com/v3/index.json
  dependencies:
    Pester: "6.3.0"
    Company.Tools: { version: "2.0.0", repository: company }
env:
  MODE: dev
  KEEP: "1"
`;
const profile = (text: string) => {
  const { config, problems } = parseProfile(`version: 1\n${text}`, base);
  assert.deepEqual(problems, []);
  assert.ok(config);
  return config;
};
const problems = (text: string, on = base) => parseProfile(text, on).problems.map((p) => `${p.start.line + 1}:${p.start.column + 1} ${p.message}`);

describe("profile", () => {
  it("without entries is the same as winspace.yaml", () => {
    assert.deepEqual(profile(""), parseConfig(base).config);
    assert.deepEqual(problems(newProfileText), []);
  });

  it("changes single entries of groups and keeps the others", () => {
    const c = profile("powershell:\n  dependencies:\n    Pester: \"6.2.0\"\n    Extra: \"1.0.0\"\nenv:\n  MODE: test\n");
    assert.deepEqual(c.powershell.dependencies.map((d) => `${d.name} ${d.version}`).sort(), ["Company.Tools 2.0.0", "Extra 1.0.0", "Pester 6.2.0"]);
    assert.deepEqual(c.env, { KEEP: "1", MODE: "test" });
    assert.equal(c.powershell.module, "App/App.psd1");
  });

  it("replaces lists as a whole", () => {
    assert.deepEqual(profile("tools:\n  powershell: [\"5.1\"]\n").tools.powershell, ["5.1"]);
  });

  it("does not mix the source of a module with the old one", () => {
    const [tools] = profile("powershell:\n  dependencies:\n    Company.Tools: { version: \"3.0.0\", path: ../Tools }\n").powershell.dependencies.filter((d) => d.name === "Company.Tools");
    assert.deepEqual(tools, { name: "Company.Tools", version: "3.0.0", source: { kind: "path", path: "../Tools" } });
  });

  it("treats upper and lower case as the same name", () => {
    const c = profile("powershell:\n  dependencies:\n    pester: \"6.2.0\"\nenv:\n  mode: x\n");
    assert.equal(c.powershell.dependencies.filter((d) => d.name.toLowerCase() === "pester").length, 1);
    assert.deepEqual(c.env, { KEEP: "1", mode: "x" });
  });

  it("removes entries without a value", () => {
    const c = profile("powershell:\n  module:\n  dependencies:\n    pester:\nenv:\n  KEEP: null\n");
    assert.deepEqual([c.powershell.module, c.powershell.dependencies.map((d) => d.name), c.env], [undefined, ["Company.Tools"], { MODE: "dev" }]);
  });

  it("reports mistakes at their place", () => {
    const one = (text: string, expected: RegExp) => {
      const found = problems(text);
      assert.equal(found.length, 1, found.join("\n"));
      assert.match(found[0] ?? "", expected);
    };
    one("version: 1\nenv:\n  NOPE:\n", /^3:3 "env\.NOPE" is not in winspace\.yaml/);
    one("version: 1\nname: x\n", /^2:1 Unknown entry "name"/);
    one("version: 1\nenv:\n", /^2:\d+ "env" must be a group/);
    one("version: 1\ntools:\n  powershell: [\"7.6\"]\n", /^3:16 .*exact version/);
    // The module of winspace.yaml still uses this repository
    one("version: 1\npowershell:\n  repositories:\n    company:\n", /^\d+:\d+ Together with winspace\.yaml: The repository "company" is not listed/);
    assert.deepEqual(problems("version: 1\n", "version: 1\n"), ["1:1 winspace.yaml has errors. Correct them first, because this profile builds on it."]);
  });

  it("has a schema for the editor that accepts what WinSpace accepts", () => {
    const schema = JSON.parse(readFileSync(new URL("../../../schema/winspace.schema.json", import.meta.url), "utf8")) as Record<string, unknown>;
    const valid = new Ajv({ allowUnionTypes: true, keywords: ["x-expected", "x-planned"] }).compile(profileSchema(schema, { removals: true }));
    const accepts = (text: string) => valid(parse(text));
    assert.ok(accepts("version: 1\ntools:\n  node:\n  powershell: [\"5.1\"]\npowershell:\n  module:\n  dependencies:\n    Pester:\n    A: \"1.0\"\nenv:\n  X:\n"));
    for (const wrong of ["{}", "version: 1\nname: x", "version: 1\nenv:", "version: 1\ntools:\n  node: 22"]) assert.equal(accepts(wrong), false, wrong);
  });
});

describe("files", () => {
  let tmp: string, root: string, project: string;
  beforeEach(async () => {
    tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "win space ä-")));
    [root, project] = [path.join(tmp, "root"), path.join(tmp, "my project")];
    await fs.mkdir(project);
  });
  afterEach(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

  it("finds the profiles of a project", async () => {
    await createFile(project, "winspace.ps5.yaml", "version: 1\ntools:\n  powershell: [\"5.1\"]\n");
    assert.deepEqual(await listProfiles(project), [], "a profile alone is not enough");
    for (const name of ["winspace.yaml", "winspace.a.b.yaml", "winspace.yaml.bak", "winspace.schema.json"]) await createFile(project, name, base);
    assert.deepEqual(await listProfiles(project), [BASE, "ps5"]);
    assert.deepEqual((await loadConfig(project, "ps5")).config?.tools.powershell, ["5.1"]);
    await assert.rejects(loadConfig(project, "gone"), code("CONFIG_INVALID", /winspace\.gone\.yaml does not exist/));
    assert.deepEqual([profileOf("WinSpace.yaml"), profileOf("winspace.PS5.yaml"), profileOf("other.yaml"), profileFile("x")], [BASE, "PS5", undefined, "winspace.x.yaml"]);
    assert.deepEqual(["ps5", "a.b", "../x", "", "-x"].map(isProfileName), [true, false, false, false, false]);
  });

  it("keeps a lock file for each profile and starts with the entries of winspace.lock", async () => {
    const entry = (version: string) => ({ version, url: `https://example.com/${version}`, sha256: "a".repeat(64) });
    await writeLock(project, { tools: { powershell: entry("7.6.11") }, powershellModules: { Pester: { ...entry("6.3.0"), repository: "x" } } });
    await writeLock(project, { ...emptyLock(), powershellModules: { Pester: { ...entry("6.2.0"), repository: "x" } } }, "old");
    const lock = await readLock(project, "old");
    assert.deepEqual([lock.tools.powershell?.version, lock.powershellModules.Pester?.version], ["7.6.11", "6.2.0"]);
    assert.equal((await readLock(project)).powershellModules.Pester?.version, "6.3.0");
    assert.deepEqual((await fs.readdir(project)).sort(), ["winspace.lock", "winspace.old.lock"]);
    await assert.rejects(deleteDraft(project, "winspace.old.lock"), code("DELETE_REFUSED"));
  });

  it("copies templates into projects without overwriting", async () => {
    await saveTemplate(root, "module", `# my comment\n${base}`);
    await saveTemplate(root, "ps5", "version: 1\ntools:\n  powershell: [\"5.1\"]\n");
    await assert.rejects(saveTemplate(root, "ps5", ""), code("FILE_EXISTS"));
    assert.deepEqual(await listTemplates(root), ["module", "ps5"]);

    const text = await fs.readFile(await useTemplate(await readTemplate(root, "module"), project, BASE), "utf8");
    assert.match(text, /# my comment/);
    assert.equal(parseConfig(text).config?.name, "my-project");
    await useTemplate(await readTemplate(root, "ps5"), project, "ps5");
    await useTemplate(await readTemplate(root, "module"), project, "full"); // name is removed, because a profile has none
    for (const p of ["ps5", "full"]) assert.deepEqual((await loadConfig(project, p)).problems, []);
    await assert.rejects(useTemplate(await readTemplate(root, "ps5"), project, "ps5"), code("FILE_EXISTS"));
  });

  it("remembers projects, newest first and each only once", async () => {
    assert.deepEqual(await listProjects(root), []);
    for (const name of ["a", "b", "a"]) await rememberProject(root, { path: path.join(tmp, name), name });
    assert.deepEqual((await listProjects(root)).map((p) => p.name), ["a", "b"]);
    await forgetProject(root, path.join(tmp, "a"));
    assert.deepEqual((await listProjects(root)).map((p) => p.name), ["b"]);
    assert.deepEqual(await fs.readdir(root), ["projects.json"]);
    await fs.writeFile(path.join(root, "projects.json"), "[1, {");
    assert.deepEqual(await listProjects(root), []);
  });
});

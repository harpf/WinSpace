import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseConfig, parseProfile } from "../../src/core/config.ts";
import { ownVersions, removeDependency, setDependency, setModule, setPowerShell } from "../../src/core/edit.ts";
import { code } from "./expect.ts";

const file = `# my project
version: 1
name: x

tools:
  powershell: ["5.1", "7.6.0"]   # both

powershell:
  dependencies:
    # for tests
    Pester: "6.0.0"      # keep
    Tools:
      version: "1.0.0"
      repository: company

  repositories:
    company: https://example.com

env:
  A: b
`;
/** Lines that differ: "-" old, "+" new. */
const diff = (before: string, after: string) => {
  const [a, b] = [before.split("\n"), after.split("\n")];
  return [...a.filter((l) => !b.includes(l)).map((l) => `-${l}`), ...b.filter((l) => !a.includes(l)).map((l) => `+${l}`)];
};
const valid = (text: string) => assert.deepEqual(parseConfig(text).problems, [], text);

describe("changing winspace.yaml", () => {
  it("adds a module from a repository", () => {
    const one = setModule(file, "Company.App", { version: "1.0", repository: "company" });
    assert.deepEqual(diff(file, one), ['+    Company.App: { version: "1.0", repository: company }']);
    valid(one);
    assert.deepEqual(diff(file, setModule(file, "tools", { version: "1.1.0", repository: "company" })), ['-      version: "1.0.0"', '+      version: "1.1.0"']);
  });

  it("adds a module from a folder and later changes only its version", () => {
    const one = setModule(file, "Common", { version: "1.0", path: "../Common" });
    assert.deepEqual(diff(file, one), ['+    Common: { version: "1.0", path: "../Common" }']);
    valid(one);
    assert.deepEqual(diff(one, setModule(one, "common", { version: "1.1", path: "../Common" })), ['-    Common: { version: "1.0", path: "../Common" }', '+    Common: { version: "1.1", path: "../Common" }']);
    const share = setModule(one, "Common", { version: "1.1", path: "\\\\server\\modules\\Common" });
    assert.deepEqual(parseConfig(share).config?.powershell.dependencies.at(-1), { name: "Common", version: "1.1", source: { kind: "path", path: "\\\\server\\modules\\Common" } });
    valid(setModule(file, "Tools", { version: "2.0", path: "x" }));
  });

  it("adds a module and touches nothing else", () => {
    const after = setDependency(file, "New.One", "2.0.0");
    assert.deepEqual(diff(file, after), ['+    New.One: "2.0.0"']);
    assert.equal(after.split("\n").length, file.split("\n").length + 1);
    valid(after);
  });

  it("changes a version and keeps comments, spelling and source", () => {
    assert.deepEqual(diff(file, setDependency(file, "pester", "6.3.0")), ['-    Pester: "6.0.0"      # keep', '+    Pester: "6.3.0"      # keep']);
    assert.deepEqual(diff(file, setDependency(file, "Tools", "1.1.0")), ['-      version: "1.0.0"', '+      version: "1.1.0"']);
  });

  it("removes a module with all its lines", () => {
    assert.deepEqual(diff(file, removeDependency(file, "TOOLS")), ["-    Tools:", '-      version: "1.0.0"', "-      repository: company"]);
    assert.deepEqual(diff(file, removeDependency(file, "Pester")), ['-    Pester: "6.0.0"      # keep']);
    assert.equal(removeDependency(file, "Unknown"), file);
  });

  it("creates and removes the groups around it", () => {
    const small = "version: 1\nname: x\ntools:\n  powershell: [\"5.1\"]\n";
    const added = setDependency(small, "A", "1.0");
    assert.equal(added, `${small}\npowershell:\n  dependencies:\n    A: "1.0"\n`);
    assert.deepEqual(parseConfig(removeDependency(added, "A")).config, parseConfig(small).config);
    const module = `${small}powershell:\n  module: A/A.psd1\n`;
    const both = setDependency(module, "A", "1.0");
    assert.equal(both, `${module.trimEnd()}\n  dependencies:\n    A: "1.0"\n`);
    assert.equal(removeDependency(both, "A"), module);
  });

  it("works with other ways of writing", () => {
    const head = "version: 1\nname: x\ntools: { powershell: ['5.1'] }\n";
    for (const text of [`${head}powershell: { dependencies: { A: "1.0" } }\n`, `${head}powershell:\n    dependencies:\n        A: '1.0'`, `${head}powershell:\n  dependencies: {}\n`]) {
      for (const eol of ["\n", "\r\n"]) {
        const after = setDependency(text.replaceAll("\n", eol), "B", "2.0");
        assert.equal(parseConfig(after).config?.powershell.dependencies.find((d) => d.name === "B")?.version, "2.0", after);
        if (!text.includes("{ dep") && !text.includes("{}")) assert.equal(after, `${text.replaceAll("\n", eol)}${eol}        B: "2.0"`);
        assert.ok(!parseConfig(removeDependency(after, "B")).config?.powershell.dependencies.some((d) => d.name === "B"));
      }
    }
    assert.throws(() => setDependency("a: [", "B", "1.0"), code("CONFIG_INVALID"));
  });

  it("marks a module as removed in a profile and takes that back", () => {
    const base = "version: 1\nname: x\ntools:\n  powershell: [\"5.1\"]\npowershell:\n  dependencies:\n    A: \"1.0\"\n";
    const names = (text: string) => parseProfile(text, base).config?.powershell.dependencies.map((d) => `${d.name} ${d.version}`);
    const removed = setDependency("version: 1\n", "A", null);
    assert.deepEqual(names(removed), []);
    const back = setDependency(removed, "A", "2.0");
    assert.deepEqual(names(back), ["A 2.0"]);
    assert.deepEqual(names(setDependency(back, "A", null)), []);
  });

  it("knows and changes the versions that can be looked up", () => {
    assert.deepEqual(ownVersions(file), [{ kind: "powershell", name: "PowerShell", version: "7.6.0" }, { kind: "module", name: "Pester", version: "6.0.0" }]);
    assert.deepEqual(ownVersions("version: 1\n"), []);
    assert.deepEqual(diff(file, setPowerShell(file, "7.6.0", "7.6.11")), ['-  powershell: ["5.1", "7.6.0"]   # both', '+  powershell: ["5.1", "7.6.11"]   # both']);
    assert.throws(() => setPowerShell(file, "7.1.0", "7.6.11"), code("CONFIG_INVALID"));
  });
});

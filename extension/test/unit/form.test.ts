import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseConfig, parseProfile } from "../../src/core/config.ts";
import { applyForm, readForm } from "../../src/core/form.ts";
import type { FormChange, FormPath } from "../../src/core/formTypes.ts";
import { code } from "./expect.ts";

const base = `# my project
version: 1
name: demo

tools:
  powershell: ["5.1", "7.6.0"]   # both

powershell:
  module: App/App.psd1
  dependencies:
    Pester: "6.0.0"      # tests
    Inner: { version: "1.0", path: ../Inner }

env:
  MODE: dev   # keep
`;
const set = (path: FormPath, value: Extract<FormChange, { op: "set" }>["value"]): FormChange => ({ op: "set", path, value });
const diff = (before: string, after: string) => {
  const [a, b] = [before.split("\n"), after.split("\n")];
  return [...a.filter((l) => !b.includes(l)).map((l) => `-${l}`), ...b.filter((l) => !a.includes(l)).map((l) => `+${l}`)];
};

describe("form for winspace.yaml", () => {
  it("shows the content and names what only the text shows", () => {
    const s = readForm(`${base}setup:\n  - x\n`, { file: "winspace.yaml", sevens: ["7.6.11"], manifests: ["a"] });
    assert.deepEqual([s.isProfile, s.name, s.autostart, s.shells.value, s.sevens, s.module.value, s.tests.value], [false, "demo", true, ["5.1", "7.6.0"], ["7.6.0", "7.6.11"], "App/App.psd1", ""]);
    assert.deepEqual(s.modules, [{ name: "Pester", version: "6.0.0", origin: "own", source: "", folder: false }, { name: "Inner", version: "1.0", origin: "own", source: "../Inner", folder: true }]);
    assert.deepEqual(s.env, [{ name: "MODE", value: "dev", origin: "own" }]);
    assert.deepEqual(s.others, ["setup"]);
    assert.deepEqual(s.problems, []);
  });

  it("changes the system modules", () => {
    const path: FormPath = ["powershell", "systemModules"];
    const show = (text: string, below?: string) => readForm(text, { file: "x", ...(below !== undefined && { base: below }) }).systemModules;
    assert.deepEqual(show(base), { value: "all", origin: "own" });
    assert.equal(applyForm(base, set(path, "all")), base);
    const none = applyForm(base, set(path, []));
    assert.deepEqual(diff(base, none), ["+  systemModules: []"]);
    const listed = applyForm(none, set(path, ["Dism"]));
    assert.deepEqual(show(listed).value, ["Dism"]);
    assert.equal(applyForm(listed, set(path, "all")), base);
    assert.throws(() => applyForm(none, set(path, ["not a name"])), code("CONFIG_INVALID"));
    // A profile must name "all" if winspace.yaml has a list
    const profile = applyForm("version: 1\n", set(path, "all"), listed);
    assert.deepEqual(show(profile, listed), { value: "all", origin: "own" });
    assert.deepEqual(show("version: 1\n", listed), { value: ["Dism"], origin: "base" });
  });

  it("changes only the lines concerned", () => {
    const changed = (change: FormChange) => diff(base, applyForm(base, change));
    assert.deepEqual(changed(set(["name"], " new-name ")), ["-name: demo", "+name: new-name"]);
    assert.deepEqual(changed(set(["name"], "123")), ["-name: demo", "+name: \"123\""]);
    assert.deepEqual(changed(set(["tools", "powershell"], ["5.1"])), ["-  powershell: [\"5.1\", \"7.6.0\"]   # both", "+  powershell: [\"5.1\"]   # both"]);
    assert.deepEqual(changed(set(["env", "MODE"], "on")), ["-  MODE: dev   # keep", "+  MODE: \"on\"   # keep"]);
    assert.deepEqual(changed(set(["env", "PATH_2"], "C:\\a \"b\" #c")), ["+  PATH_2: \"C:\\\\a \\\"b\\\" #c\""]);
    assert.deepEqual(changed(set(["powershell", "tests"], "tests")), ["+  tests: tests"]);
    assert.deepEqual(changed(set(["powershell", "module"], "")), ["-  module: App/App.psd1"]);
    assert.deepEqual(changed(set(["powershell", "dependencies", "pester"], "6.3.0")), ["-    Pester: \"6.0.0\"      # tests", "+    Pester: \"6.3.0\"      # tests"]);
    assert.deepEqual(changed(set(["space", "autostart"], true)), []);
    assert.deepEqual(changed(set(["space", "autostart"], false)), ["+space:", "+  autostart: false"]);
    assert.deepEqual(changed({ op: "remove", path: ["env", "MODE"] }), ["-env:", "-  MODE: dev   # keep"]);
  });

  it("keeps lists in other ways of writing readable", () => {
    const text = "version: 1\nname: x\ntools:\n  powershell:\n    - \"5.1\"\nenv:\n  A: b\n";
    const after = applyForm(text, set(["tools", "powershell"], ["5.1", "7.6.11"]));
    assert.deepEqual(parseConfig(after).config?.tools.powershell, ["5.1", "7.6.11"]);
    assert.match(after, /\nenv:\n {2}A: b\n/);
  });

  it("refuses new mistakes, but can work on a file with old ones", () => {
    assert.throws(() => applyForm(base, set(["name"], "a b")), code("CONFIG_INVALID", /name/));
    assert.throws(() => applyForm(base, set(["tools", "powershell"], [])), code("CONFIG_INVALID"));
    assert.throws(() => applyForm(base, set(["env", "a b"], "x")), code("CONFIG_INVALID"));
    const broken = base.replace("6.0.0", "5.0.0");
    assert.equal(readForm(broken, { file: "" }).problems[0]?.line, 10);
    assert.match(applyForm(broken, set(["name"], "other")), /name: other/);
    assert.match(readForm("a: [", { file: "" }).broken ?? "", /./);
    assert.doesNotThrow(() => readForm("version: 1\ntools: 5\nenv: [a]\npowershell:\n  dependencies: x\n", { file: "" }));
  });

  it("changes nothing that the form does not show", () => {
    for (const path of [["setup"], ["version"], ["powershell", "repositories"], ["powershell", "other", "x"], ["env"], ["powershell", "dependencies", "A", "path"], ["__proto__", "x"], ["env", ""]] as FormPath[]) {
      assert.throws(() => applyForm(base, set(path, "x")), code("CONFIG_INVALID", /cannot be changed/), path.join("."));
    }
  });
});

describe("modules from a folder in the form", () => {
  const path: FormPath = ["powershell", "dependencies", "Inner"];
  it("get a new version without losing their folder", () => {
    assert.deepEqual(diff(base, applyForm(base, set(path, { version: "1.1", path: "../Inner" }))), ["-    Inner: { version: \"1.0\", path: ../Inner }", "+    Inner: { version: \"1.1\", path: ../Inner }"]);
    // A profile must name the folder again, otherwise the module would come from the Gallery
    const profile = applyForm("version: 1\n", set(path, { version: "1.1", path: "../Inner" }), base);
    assert.deepEqual(parseProfile(profile, base).config?.powershell.dependencies.at(-1), { name: "Inner", version: "1.1", source: { kind: "path", path: "../Inner" } });
    assert.equal(applyForm("version: 1\n", set(path, { version: "1.0", path: "../Inner" }), base), "version: 1\n");
  });
});

describe("repositories in the form", () => {
  const path: FormPath = ["powershell", "repositories", "company"];
  it("can be added, changed and removed", () => {
    const one = applyForm(base, set(path, "\\\\server\\repo"));
    assert.deepEqual(readForm(one, { file: "" }).repositories, [{ name: "company", value: "\\\\server\\repo", origin: "own" }]);
    const used = applyForm(one, set(["powershell", "dependencies", "A"], { version: "1.0", repository: "company" }));
    assert.equal(readForm(used, { file: "" }).modules.find((m) => m.name === "A")?.source, "company");
    assert.throws(() => applyForm(used, { op: "remove", path }), code("CONFIG_INVALID", /not listed/));
    assert.throws(() => applyForm(base, set(path, "https://a:b@c.example")), code("CONFIG_INVALID", /login/));
    assert.equal(applyForm(one, { op: "remove", path }), base);
  });
});

describe("form for a profile", () => {
  const apply = (text: string, change: FormChange) => {
    const after = applyForm(text, change, base);
    assert.deepEqual(parseProfile(after, base).problems, [], after);
    return after;
  };
  const read = (text: string) => readForm(text, { file: "winspace.old.yaml", base });

  it("shows where every value comes from", () => {
    const s = read("version: 1\ntools:\n  powershell: [\"5.1\"]\npowershell:\n  module:\n  dependencies:\n    pester: \"6.3.0\"\n    Inner:\n    New: \"1.0\"\nenv:\n  X: y\n");
    assert.deepEqual([s.shells.origin, s.module.origin, s.tests.origin], ["own", "removed", "base"]);
    assert.deepEqual(s.modules.map((m) => [m.name, m.version, m.origin, m.before]), [["Pester", "6.3.0", "own", "6.0.0"], ["Inner", "1.0", "removed", undefined], ["New", "1.0", "own", undefined]]);
    assert.deepEqual(s.env, [{ name: "MODE", value: "dev", origin: "base" }, { name: "X", value: "y", origin: "own" }]);
  });

  it("stores only differences and returns to the value of winspace.yaml", () => {
    const start = "version: 1\n";
    const one = apply(start, set(["env", "MODE"], "test"));
    assert.equal(one, "version: 1\n\nenv:\n  MODE: test\n");
    assert.deepEqual(read(apply(one, set(["env", "MODE"], "dev"))).env, read(start).env);
    assert.doesNotMatch(apply(one, { op: "reset", path: ["env", "MODE"] }), /env/);
    assert.doesNotMatch(apply(apply(start, set(["tools", "powershell"], ["5.1"])), set(["tools", "powershell"], ["5.1", "7.6.0"])), /tools/);
  });

  it("marks entries of winspace.yaml as removed and takes that back", () => {
    let text = "version: 1\n";
    for (const path of [["env", "MODE"], ["powershell", "module"], ["powershell", "dependencies", "Pester"]] as FormPath[]) text = apply(text, { op: "remove", path });
    const s = read(text);
    assert.deepEqual([s.env[0]?.origin, s.module.origin, s.modules[0]?.origin], ["removed", "removed", "removed"]);
    assert.deepEqual(parseProfile(text, base).config?.env, {});
    assert.equal(read(apply(text, { op: "reset", path: ["env", "MODE"] })).env[0]?.origin, "base");
    const own = apply("version: 1\n", set(["env", "OWN"], "1"));
    assert.doesNotMatch(apply(own, { op: "remove", path: ["env", "OWN"] }), /OWN/);
  });
});

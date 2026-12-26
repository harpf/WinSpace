import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkDisk, checkFolder, checkPowerShell, checkWindows, describeChecks } from "../../src/core/systemCheck.ts";

describe("system check", () => {
  const states = (output: string) => checkPowerShell(output).map((r) => r.status);

  it("knows the supported versions of Windows", () => {
    const of = (version: string, arch = "x64", platform = "win32") => checkWindows(platform, arch, version).status;
    assert.deepEqual(["10.0.20348", "10.0.22631", "10.0.26100"].map((v) => of(v)), ["ok", "ok", "ok"]);
    assert.deepEqual(["10.0.19045", "10.0.17763", "x"].map((v) => of(v)), ["warning", "warning", "warning"]);
    assert.deepEqual([of("10.0.26100", "arm64"), of("6.1", "x64", "linux")], ["error", "error"]);
  });

  it("finds unsuitable folders", () => {
    const of = (root: string) => checkFolder(root).status;
    assert.deepEqual(["C:\\Users\\ada\\AppData\\Local\\winspace", "\\\\server\\share", "C:\\Users\\ada\\OneDrive - X\\ws", `C:\\${"a".repeat(80)}`].map(of), ["ok", "warning", "warning", "warning"]);
    assert.deepEqual([100, 1024 ** 3, 1024 ** 4].map((n) => checkDisk(n).status), ["error", "warning", "ok"]);
  });

  it("explains what administrators have restricted", () => {
    assert.deepEqual(states("5.1.26100.1|FullLanguage|Undefined|Undefined\r\n"), ["ok", "ok", "ok"]);
    assert.deepEqual(states("5.1.26100.1|FullLanguage|Undefined|RemoteSigned"), ["ok", "ok", "ok"]);
    assert.deepEqual(states("5.1.26100.1|FullLanguage|AllSigned|RemoteSigned"), ["ok", "ok", "error"]);
    assert.deepEqual(states("5.1.26100.1|ConstrainedLanguage|Undefined|Restricted"), ["ok", "error", "error"]);
    for (const broken of ["", "Access denied", "2.0|FullLanguage|Undefined|Undefined"]) assert.deepEqual(states(broken), ["error"]);
  });

  it("writes a table that no answer can break", () => {
    const text = describeChecks([{ name: "A", status: "ok", text: "x | y\nz" }, { name: "B", status: "error", text: "bad", solution: "Do this." }], "1.0");
    assert.match(text, /1 problems, 0 warnings/);
    assert.match(text, /\| A \| x \\\| y z \|/);
    assert.match(text, /\*\*B:\*\* Do this\./);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseNuspec } from "../../src/core/nuspec.ts";
import { compareVersions, describeRange, parseRange, satisfies } from "../../src/core/versions.ts";

describe("versions", () => {
  it("are compared by number", () => {
    const sorted = ["0.9", "1.0-alpha", "1.0-beta", "1.0", "1.0.1", "1.2", "1.10", "2.0.0.1"];
    assert.deepEqual([...sorted].reverse().sort(compareVersions), sorted);
    assert.equal(compareVersions("1.0", "1.0.0.0"), 0);
    assert.equal(compareVersions("1.0-Beta", "1.0.0-beta"), 0);
  });
  it("ranges follow the rules of NuGet", () => {
    const cases: [string, string[], string[]][] = [
      ["", ["0.1", "9"], []], ["1.0", ["1.0", "9"], ["0.9", "1.0-beta"]], ["[1.0]", ["1.0.0"], ["1.0.1", "0.9"]],
      ["[1.0, 2.0)", ["1.0", "1.9.9"], ["2.0", "0.9"]], ["(1.0,]", ["1.0.1"], ["1.0"]], ["(,2.0]", ["0.1", "2.0"], ["2.0.1"]],
    ];
    for (const [text, yes, no] of cases) {
      const range = parseRange(text);
      assert.ok(range, text);
      for (const v of yes) assert.ok(satisfies(v, range), `${v} in ${text}`);
      for (const v of no) assert.ok(!satisfies(v, range), `${v} not in ${text}`);
    }
    for (const bad of ["1.*", "[1.0", "(1.0)", "[]", "x"]) assert.equal(parseRange(bad), undefined, bad);
    assert.deepEqual(["", "[1.0]", "1.0", "(1.0,2.0)"].map((t) => describeRange(parseRange(t) ?? {})), ["any version", "version 1.0", "at least 1.0", "newer than 1.0 and older than 2.0"]);
  });
});

describe("package description", () => {
  it("is read with dependencies, comments and special characters", () => {
    assert.deepEqual(parseNuspec(`<?xml version="1.0"?><package xmlns="http://x"><metadata>
      <!-- <id>wrong</id> --><id>My.Module</id><version> 1.2.0 </version><description>a &amp; b</description>
      <dependencies><group><dependency id="A" version="[1.0, )" /><dependency version='[2.0]' id='B&#x2E;C'></dependency><dependency id="D"/></group></dependencies>
    </metadata></package>`), {
      id: "My.Module", version: "1.2.0",
      dependencies: [
        { name: "A", range: { min: "1.0", minExclusive: false } },
        { name: "B.C", range: { min: "2.0", max: "2.0" } },
        { name: "D", range: {} },
      ],
    });
    for (const bad of ["", "<id>x</id>", "<id>x</id><version>1</version><dependency id='a' version='1.*'/>"]) assert.equal(parseNuspec(bad), undefined);
  });
});

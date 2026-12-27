import assert from "node:assert/strict";
import * as path from "node:path";
import { describe, it } from "node:test";
import { mergeCoverage, missedLines, summarize, toCobertura, type CoveredCommand } from "../../src/core/coverage.ts";
import { parseReport } from "../../src/core/pester.ts";

const at = (line: number, column: number, hits: number): CoveredCommand => ({ line, column, endLine: line, endColumn: column + 5, hits });
const project = path.resolve("/my project");
const [a, b] = [path.join(project, "App", "A&B.ps1"), path.join(project, "App", "Z.psm1")];

describe("coverage", () => {
  it("adds up the versions of PowerShell", () => {
    const merged = mergeCoverage([[{ file: b, commands: [at(3, 1, 0), at(1, 1, 2)] }], [{ file: b, commands: [at(1, 1, 1), at(3, 1, 1), at(3, 9, 0)] }, { file: a, commands: [at(1, 1, 0)] }]]);
    assert.deepEqual(merged, [{ file: a, commands: [at(1, 1, 0)] }, { file: b, commands: [at(1, 1, 3), at(3, 1, 1), at(3, 9, 0)] }]);
    assert.deepEqual(summarize(merged), { percent: 50, commands: 4, executed: 2 });
    assert.deepEqual(merged.map(missedLines), [[1], [3]]);
    assert.equal(summarize([]).percent, 100);
  });

  it("never calls 99.9 percent everything", () => {
    assert.equal(summarize([{ file: a, commands: Array.from({ length: 1000 }, (_, i) => at(i, 1, i)) }]).percent, 99);
  });

  it("is written as Cobertura", () => {
    const xml = toCobertura(project, [{ file: a, commands: [at(1, 1, 2), at(3, 1, 1), at(3, 9, 0)] }], new Date(5));
    assert.match(xml, /<coverage line-rate="0\.5000" branch-rate="1" lines-covered="1" lines-valid="2" .* timestamp="5">/);
    assert.match(xml, /filename="App\/A&amp;B\.ps1"/);
    assert.match(xml, /<line number="1" hits="2"\/>\n\s*<line number="3" hits="0"\/>/);
  });

  it("is read from the report, also from an older or empty one", () => {
    const read = (coverage: unknown) => parseReport(JSON.stringify({ error: null, tests: [], errors: [], coverage })).coverage;
    assert.deepEqual(read([{ file: a, ...at(1, 1, 1) }, { file: a, ...at(2, 1, 0) }]), [{ file: a, commands: [at(1, 1, 1), at(2, 1, 0)] }]);
    assert.deepEqual([read(null), read(undefined), read([])], [[], [], []]);
  });
});

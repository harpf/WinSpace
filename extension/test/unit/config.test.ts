import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parseConfig, parseProfile } from "../../src/core/config.ts";

const base = "version: 1\nname: demo\n";
const tools = "tools:\n  powershell: [\"5.1\", \"7.6.11\"]\n";

/** Problems as "line:column message", counted from 1 as an editor shows them. */
const problems = (text: string) => parseConfig(text).problems.map((p) => `${p.start.line + 1}:${p.start.column + 1} ${p.message}`);

function expectOne(text: string, at: string, message: RegExp): void {
  const found = problems(text);
  assert.equal(found.length, 1, found.join("\n") || "no problem reported");
  assert.ok(found[0]?.startsWith(`${at} `), `${found[0]} is not at ${at}`);
  assert.match(found[0] ?? "", message);
}

describe("valid configuration", () => {
  it("fills in the defaults", () => {
    assert.deepEqual(parseConfig(base).config, {
      name: "demo", autostart: true, tools: { powershell: [] },
      powershell: { systemModules: "all", repositories: {}, dependencies: [], testMatrix: { dependencies: {} } },
      clean: [], env: {}, setup: [], tasks: {},
    });
  });

  it("reads every example of the documentation", () => {
    for (const file of ["../../../docs/configuration.md", "../../../docs/technical-plan.md", "../../../README.md"]) {
      const text = readFileSync(new URL(file, import.meta.url), "utf8").replace(/\r\n/g, "\n");
      const blocks = [...text.matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");
      assert.ok(blocks.length > 0);
      for (const block of blocks.filter((b) => b.startsWith("# winspace."))) {
        const all = `${base}${tools}powershell:\n  module: A/A.psd1\n  dependencies:\n    Pester: "6.3.0"\n`;
        assert.deepEqual(parseProfile(block, all).problems, [], block);
      }
      for (const block of blocks.filter((b) => !b.startsWith("# winspace."))) assert.deepEqual(problems(block.startsWith("version:") ? block : base + tools + block), [], block);
    }
  });

  it("reads the sample projects with their profiles", () => {
    const examples = new URL("../../../examples/", import.meta.url);
    for (const name of readdirSync(examples)) {
      const read = (file: string) => readFileSync(new URL(`${name}/${file}`, examples), "utf8");
      const base = read("winspace.yaml");
      assert.deepEqual(problems(base), [], name);
      for (const file of readdirSync(new URL(name, examples)).filter((f) => /^winspace\..+\.yaml$/.test(f))) assert.deepEqual(parseProfile(read(file), base).problems, [], file);
    }
  });

  it("has every setting of the schema in the reference", () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
    const reference = read("../../../docs/configuration.md");
    const names = new Set<string>();
    const collect = (value: unknown): void => {
      if (typeof value !== "object" || value === null) return;
      for (const [key, child] of Object.entries(value)) {
        if (key === "properties") Object.keys(child as object).forEach((n) => names.add(n));
        collect(child);
      }
    };
    collect(JSON.parse(read("../../../schema/winspace.schema.json")));
    assert.ok(names.size > 15);
    assert.deepEqual([...names].filter((n) => !reference.includes(`\`${n}\``)), []);
  });

  it("accepts only the supported generation of Pester", () => {
    const at = (entry: string) => `${base}${tools}powershell:\n  dependencies:\n    ${entry}\n`;
    assert.deepEqual(problems(at('Pester: "6.0.0"')), []);
    for (const old of ["3.4.0", "4.10.1", "5.8.0"]) expectOne(at(`pester: "${old}"`), "7:13", /only Pester 6/);
    expectOne(at('Pester: { version: "5.8.0" }'), "7:24", /only Pester 6/);
  });

  it("knows all sources of modules", () => {
    const { config } = parseConfig(`${base}${tools}powershell:
  systemModules: [Dism]
  repositories:
    Company: https://example.com/v3/index.json
    share: \\\\server\\repo
  dependencies:
    Pester: "6.3.0"
    A: { version: "2.0.0", repository: company }
    B: { version: "1.4.0-beta1", path: '..\\B' }
    C: { version: "1.0", repository: psgallery }
`);
    assert.deepEqual(config?.powershell.dependencies, [
      { name: "Pester", version: "6.3.0", source: { kind: "repository", repository: "PSGallery" } },
      { name: "A", version: "2.0.0", source: { kind: "repository", repository: "Company" } },
      { name: "B", version: "1.4.0-beta1", source: { kind: "path", path: "..\\B" } },
      { name: "C", version: "1.0", source: { kind: "repository", repository: "PSGallery" } },
    ]);
    assert.deepEqual(config?.powershell.systemModules, ["Dism"]);
    assert.equal(config?.powershell.repositories.share, "\\\\server\\repo");
  });

  it("accepts Windows line endings, a byte order mark and an empty module list", () => {
    assert.deepEqual(problems(`\ufeff${base}${tools}powershell:\n  systemModules: []\n`.replace(/\n/g, "\r\n")), []);
  });
});

describe("problems point to their place", () => {
  it("version without quotes", () => {
    expectOne(`${base}tools:\n  python: "3.10.11"\n`, "4:11", /from 3\.11, but not 3\.10\.11/);
    expectOne(`${base}tools:\n  python: 3.10\n`, "4:11", /in quotes: "3\.1".*3\.10/);
    expectOne(`${base}tools:\n  powershell: [5.1]\n`, "4:16", /in quotes: "5\.1"/);
    expectOne(`${base}${tools}powershell:\n  dependencies:\n    Pester: 5.7\n`, "7:13", /in quotes: "5\.7"/);
  });
  it("version that is not exact", () => {
    expectOne(`${base}tools:\n  node: "22"\n`, "4:9", /"22", but must be an exact version/);
    expectOne(`${base}tools:\n  powershell: ["5.1", "7.6"]\n`, "4:23", /"7\.6\.11"/);
    expectOne(`${base}${tools}powershell:\n  dependencies: { Pester: latest }\n`, "6:27", /exact version/);
    expectOne(`${base}${tools}powershell:\n  dependencies:\n    A: { version: latest }\n`, "7:19", /exact version/);
  });
  it("two versions of PowerShell 7", () => expectOne(`${base}tools:\n  powershell: ["7.6.10", "7.6.11"]\n`, "4:26", /Only one version/));
  it("unknown entry with a suggestion", () => expectOne(`${base}setpu:\n  - x\n`, "3:1", /Did you mean "setup"/));
  it("unknown entry without a suggestion", () => expectOne(`${base}space:\n  fresh: always\n`, "4:3", /Unknown entry "fresh"\. Allowed: autostart/));
  it("missing entry", () => expectOne("version: 1\n", "1:1", /needs the entry "name"/));
  it("missing version of a module", () => expectOne(`${base}${tools}powershell:\n  dependencies:\n    A: { path: x }\n`, "7:5", /needs the entry "version"/));
  it("other format version", () => expectOne("version: 2\nname: x\n", "1:10", /must be 1/));
  it("wrong type", () => {
    expectOne(`${base}setup: npm ci\n`, "3:8", /must be a list/);
    expectOne(`${base}space:\n  autostart: "yes"\n`, "4:14", /true or false/);
  });
  it("invalid name", () => {
    expectOne("version: 1\nname: my project\n", "2:7", /letters, digits/);
    expectOne(`${base}env:\n  MY-VAR: x\n`, "4:3", /not a valid name/);
  });
  it("systemModules with another word", () => expectOne(`${base}${tools}powershell:\n  systemModules: none\n`, "6:18", /"all" or a list/));
  it("YAML syntax", () => assert.match(problems(`${base}tools: [\n`)[0] ?? "", /^[34]:/));
  it("duplicate entry", () => expectOne(`${base}name: again\n`, "3:1", /unique/));
  it("empty file", () => expectOne("", "1:1", /empty/));
  it("text instead of entries", () => expectOne("hello", "1:1", /group of entries/));
  it("reports all problems, in order", () => {
    assert.deepEqual(problems(`version: 1\nname: a b\nsetup: x\nfoo: 1\n`).map((p) => p.split(":")[0]), ["2", "3", "4"]);
  });
});

describe("rules between entries", () => {
  it("powershell needs a version", () => expectOne(`${base}powershell:\n  module: a.psd1\n`, "3:1", /tools\.powershell/));
  it("module outside of the project", () => {
    expectOne(`${base}${tools}powershell:\n  module: ../a.psd1\n`, "6:11", /"\.\."/);
    expectOne(`${base}${tools}powershell:\n  module: C:\\a.psd1\n`, "6:11", /relative/);
  });
  it("tests may be the whole project", () => assert.deepEqual(problems(`${base}${tools}powershell:\n  tests: .\n`), []));
  it("unknown repository", () => expectOne(`${base}${tools}powershell:\n  dependencies:\n    A: { version: "1.0", repository: x }\n`, "7:38", /not listed/));
  it("path and repository", () => expectOne(`${base}${tools}powershell:\n  dependencies:\n    A: { version: "1.0", repository: psgallery, path: x }\n`, "7:5", /either/));
  it("name of the gallery", () => expectOne(`${base}${tools}powershell:\n  repositories:\n    psgallery: https://x\n`, "7:5", /built-in/));
  it("names that differ only in case", () => {
    expectOne(`${base}env:\n  Path1: a\n  PATH1: b\n`, "5:3", /twice/);
    expectOne(`${base}${tools}powershell:\n  dependencies:\n    pester: "6.3.0"\n    Pester: "6.3.0"\n`, "8:5", /twice/);
  });
  it("unknown placeholder", () => expectOne(`${base}env:\n  A: \${home}/x\n`, "4:6", /\$\{home\}/));
  it("folders that must never be cleaned", () => {
    for (const bad of [".", "./", "..", "../x", "a/../..", "C:\\x", "\\\\server\\x", "/x", ".git", "a/.GIT/b", ".git.", "GIT~1", "a*", "x:stream", "a "]) {
      expectOne(`${base}clean:\n  - ${JSON.stringify(bad)}\n`, "4:5", /cannot be cleaned/);
    }
  });
});

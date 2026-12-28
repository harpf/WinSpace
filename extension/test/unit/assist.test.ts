import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describe as describeEntry, explain, keysOf, placeAt, suggest, type Sources } from "../../src/core/assist.ts";
import { parseConfig } from "../../src/core/config.ts";
import { unsupported } from "../../src/core/prepare.ts";

const asked: string[] = [];
const sources: Sources = {
  powershellVersions: () => Promise.resolve(["7.6.11"]),
  nodeVersions: () => Promise.resolve(["24.24.0", "22.30.0"]),
  pythonVersions: () => Promise.resolve(["3.14.3", "3.13.9"]),
  gitVersions: () => Promise.resolve(["2.56.1.windows.2"]),
  moduleVersions: (name) => {
    asked.push(name);
    return Promise.resolve(name === "Pester" ? ["6.3.0", "6.2.0"] : []);
  },
  searchModules: (text) => Promise.resolve([{ name: "PSReadLine", version: "2.4.5", description: `for ${text}` }, { name: "Pester", version: "6.3.0", description: "" }]),
  manifests: () => Promise.resolve(["App/App.psd1"]),
  systemModules: () => Promise.resolve(["Dism", "NetTCPIP"]),
};
/** "|" is the cursor. */
function cursor(marked: string): { text: string; line: number; column: number } {
  const lines = marked.slice(0, marked.indexOf("|")).split("\n");
  return { text: marked.replace("|", ""), line: lines.length - 1, column: lines.at(-1)?.length ?? 0 };
}
const labels = async (marked: string, base?: string) => (await suggest({ ...cursor(marked), ...(base !== undefined && { base }) }, sources))?.suggestions.map((s) => s.label);
/** The line after the n-th suggestion was accepted. */
async function accept(marked: string, label: string, base?: string): Promise<string> {
  const at = cursor(marked);
  const result = await suggest({ ...at, ...(base !== undefined && { base }) }, sources);
  const s = result?.suggestions.find((x) => x.label === label);
  assert.ok(result && s, `${label} is not offered: ${JSON.stringify(result)}`);
  const line = at.text.split("\n")[at.line] ?? "";
  return line.slice(0, result.place.start) + s.insert + line.slice(result.place.end);
}
const head = "version: 1\nname: x\n";

describe("position in unfinished text", () => {
  const at = (marked: string) => {
    const c = cursor(marked);
    const p = placeAt(c.text, c.line, c.column);
    return p && `${p.kind}${p.item ? " item" : ""} ${p.path.join(".")} [${p.typed}]`;
  };
  it("finds keys, values and items of lists", () => {
    assert.equal(at("|"), "key  []");
    assert.equal(at("to|"), "key  [to]");
    assert.equal(at("tools:\n  |"), "key tools []");
    assert.equal(at("tools:\n  node: \"22\"\n\n  # note\n  po|"), "key tools [po]");
    assert.equal(at("tools:\n  powershell: [\"5.1\", \"7|\"]"), "value item tools.powershell [7]");
    assert.equal(at("clean:\n- a|"), "value item clean [a]");
    assert.equal(at("clean:\n  - |"), "value item clean []");
    assert.equal(at("powershell:\n  dependencies:\n    Pester: |"), "value powershell.dependencies.Pester []");
    assert.equal(at("powershell:\r\n  dependencies:\r\n    Pester: \"6.|\"\r\n"), "value powershell.dependencies.Pester [6.]");
    assert.equal(at("powershell:\n  dependencies:\n    A: { version: \"1|\" }"), "value powershell.dependencies.A.version [1]");
    assert.equal(at("powershell:\n  dependencies:\n    A: { version: \"1\", re| }"), "key powershell.dependencies.A [re]");
    assert.equal(at("powershell:\n  dependencies:\n    A:\n      version: 1\nenv:\n  |"), "key env []");
    assert.equal(at("# to|"), undefined);
    assert.equal(at("name: x # to|"), undefined);
  });
  it("lists the names in a group", () => assert.deepEqual(keysOf("powershell:\n  repositories:\n    a: x\n    # no: x\n    b: y\nenv:\n  c: z\n", ["powershell", "repositories"]), ["a", "b"]));
});

describe("suggestions", () => {
  it("offers missing entries, available ones first", async () => {
    assert.deepEqual(await labels(`${head}|`), ["space", "tools", "powershell", "clean", "env", "setup", "tasks"]);
    assert.deepEqual(await labels(`${head}tools:\n  node: "22.1.0"\n  |`), ["powershell", "python", "git"]);
    assert.ok(!(await labels("version: 1\n|", head))?.includes("name"), "a profile has no name");
    assert.equal(await accept(`${head}to|`, "tools"), "tools:\n  $0");
    assert.equal(await accept(`${head}tools:\n  p|: ["5.1"]`, "powershell"), "  powershell: [\"5.1\"]");
  });

  it("offers values with the right quotation marks", async () => {
    assert.equal(await accept(`${head}tools:\n  powershell: ["5.1", |]`, "7.6.11"), "  powershell: [\"5.1\", \"7.6.11\"]");
    assert.equal(await accept(`${head}tools:\n  powershell: ["7.1|"]   # x`, "7.6.11"), "  powershell: [\"7.6.11\"]   # x");
    assert.equal(await accept(`${head}tools:\n  powershell: |`, "5.1"), "  powershell: [\"5.1\"]");
    for (const typed of ["\"6.|\"", "\"6.0.0|\"", "|", "6|", "\"|"]) assert.equal(await accept(`powershell:\n  dependencies:\n    Pester: ${typed}`, "6.3.0"), "    Pester: \"6.3.0\"");
    assert.equal(await accept("powershell:\n  dependencies:\n    Pester: { version: \"|\", repository: PSGallery }", "6.2.0"), "    Pester: { version: \"6.2.0\", repository: PSGallery }");
    assert.deepEqual(await labels("space:\n  autostart: |"), ["true", "false"]);
    assert.deepEqual(await labels("powershell:\n  systemModules: |"), ["all"]);
    assert.deepEqual(await labels("powershell:\n  systemModules: [D|]"), ["Dism", "NetTCPIP"]);
    assert.deepEqual(await labels("powershell:\n  systemModules:\n    - |"), ["Dism", "NetTCPIP"]);
    assert.deepEqual(await labels("powershell:\n  module: |"), ["App/App.psd1"]);
    assert.deepEqual(await labels("powershell:\n  repositories:\n    company: x\n  dependencies:\n    A: { repository: | }"), ["PSGallery", "company"]);
    assert.deepEqual(await labels("env:\n  A: |"), []);
  });

  it("searches modules while typing", async () => {
    assert.deepEqual(await labels("powershell:\n  dependencies:\n    P|"), []);
    assert.equal(await accept("powershell:\n  dependencies:\n    PSRead|", "PSReadLine"), "    PSReadLine: \"2.4.5\"");
    assert.deepEqual(await labels("powershell:\n  dependencies:\n    pester: \"6.3.0\"\n    PSRead|"), ["PSReadLine"]);
  });

  it("offers in a profile to change or remove modules", async () => {
    const base = `${head}powershell:\n  dependencies:\n    Pester: "6.3.0"\n    A: "1.0"\n`;
    assert.deepEqual(await labels("version: 1\npowershell:\n  dependencies:\n    A: \"2.0\"\n    |", base), ["Pester", "Pester (remove)"]);
    assert.equal(await accept("version: 1\npowershell:\n  dependencies:\n    |", "Pester (remove)", base), "    Pester:");
  });
});

describe("explanations", () => {
  it("describes entries and names the newest version", async () => {
    const text = async (marked: string) => (await explain(cursor(marked), sources))?.text ?? "";
    assert.match(await text("cle|an: []"), /removed at every start/);
    assert.match(await text("powershell:\n  dependencies:\n    Pes|ter: \"6.0.0\""), /\*\*6\.3\.0\*\*[^]*packages\/Pester/);
    assert.match(await text("tools:\n  power|shell: [\"5.1\"]"), /7\.6\.11/);
    assert.match(await text("tools:\n  no|de: \"24.1.0\""), /Only for projects that need it[^]*24\.24\.0/);
    assert.deepEqual(await labels("tools:\n  node: |"), ["24.24.0", "22.30.0"]);
    assert.deepEqual(await labels("tools:\n  python: |"), ["3.14.3", "3.13.9"]);
    assert.deepEqual(await labels("tools:\n  git: |"), ["2.56.1.windows.2"]);
    assert.match(await text("tools:\n  pyt|hon: \"3.14.0\""), /\*\*3\.14\.3\*\*, \*\*3\.13\.9/);
    asked.length = 0;
    assert.equal(await text("powershell:\n  dependencies:\n    Sec|ret: { version: \"1.0\", repository: company }"), "");
    assert.equal(await text("powershell:\n  dependencies:\n    Sec|ret:\n      version: \"1.0\"\n      path: x"), "");
    for (const marked of ["Secret: { version: \"|\", repository: company }", "Secret: { path: x, version: \"|\" }", "Secret:\n      version: \"|\"\n      path: x"]) assert.deepEqual(await labels(`powershell:\n  dependencies:\n    ${marked}`), []);
    assert.deepEqual(asked, [], "names of internal modules must not be sent to the Gallery");
    assert.equal(await text("  |  "), "");
  });

  it("marks exactly what this version refuses", () => {
    const all = parseConfig(`${head}tools: { powershell: ["5.1"], node: "22.1.0", python: "3.13.1", git: "2.47.1" }\npowershell:\n  repositories: { c: "https://x" }\n  dependencies:\n    A: { version: "1.0", path: x }\nclean: [a]\nsetup: [b]\ntasks: { c: d }\n`).config;
    assert.ok(all);
    assert.deepEqual(unsupported(all), []);
    assert.deepEqual(unsupported(all, { node: {}, git: { "x-planned": true } }), ["tools.git"]);
    for (const path of ["tools.powershell", "tools.node", "tools.python", "tools.git", "powershell.module", "powershell.dependencies.A.path", "powershell.repositories", "env", "clean", "setup", "tasks", "space.autostart"]) assert.doesNotMatch(describeEntry(path.split("."), false) ?? "", /Not available/, path);
  });
});

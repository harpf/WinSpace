import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { parseConfig } from "../../src/core/config.ts";
import { applyForm, readForm } from "../../src/core/form.ts";
import { HttpClient } from "../../src/core/http.ts";
import { checkRules, CompanyRules, describeRules, isModuleAllowed, isPowerShellAllowed, mirrorsOf, parseRegistryOutput, parseRules, problemsOf, RULE_NAMES, type RegistryValue, type Rules } from "../../src/core/rules.ts";
import { GALLERY_ADDRESS, GIT_ADDRESS, GIT_LATEST, GIT_RELEASES, NODE_ADDRESS, POWERSHELL_ADDRESS, POWERSHELL_LTS, PYTHON_ADDRESS } from "../../src/core/sources.ts";
import { code } from "./expect.ts";

const value = (name: string, ...data: string[]): RegistryValue => ({ name, kind: data.length > 1 ? "MultiString" : "String", data });
const yaml = "version: 1\nname: x\ntools:\n  powershell: [\"5.1\", \"7.4.1\"]\npowershell:\n  dependencies:\n    Pester: \"6.3.0\"\n    Old.Module: \"1.0\"\n";
const rules: Rules = { blockedModules: ["old.*"], minimumPowerShell: "7.6.0", contactText: "Questions: it@example.com" };

describe("rules of a company", () => {
  it("reads all kinds of rules", () => {
    assert.deepEqual(parseRules([]), {});
    assert.deepEqual(parseRules([
      value("gallerymirror", " https://a.example/nuget/ "), value("PowerShellMirror", "https://b.example"), value("NodeMirror", "https://c.example/node/"), value("PythonMirror", "https://d.example"), value("GitMirror", "https://e.example"), value("AllowedModules", "Pester", " Company.* ", ""),
      value("BlockedModules", "A; B,C"), value("MinimumPowerShell", "7.6.0"), value("AllowModulesFromPath", "False"), value("ContactText", "Fragen: Jörg"), value("", ""),
    ]), { galleryMirror: "https://a.example/nuget", powershellMirror: "https://b.example", nodeMirror: "https://c.example/node", pythonMirror: "https://d.example", gitMirror: "https://e.example", allowedModules: ["Pester", "Company.*"], blockedModules: ["A", "B", "C"], minimumPowerShell: "7.6.0", allowModulesFromPath: false, contactText: "Fragen: Jörg" });
  });

  it("refuses to work with rules that it does not understand", () => {
    const wrong: RegistryValue[] = [value("Unknown", "x"), value("GalleryMirror", "http://a.example"), value("GalleryMirror", "https://a.example/?x=1"), value("MinimumPowerShell", "7"), value("AllowModulesFromPath", "no"), value("AllowedModules", ""), value("BlockedModules", "a b"),
      { name: "ContactText", kind: "DWord", data: ["1"] }, { name: "Sub", kind: "Key", data: [] }, value("", "x")];
    for (const w of wrong) assert.throws(() => parseRules([w]), code("RULES_INVALID", /administrator/), w.name);
  });

  it("reads the answer of PowerShell and notices when it is incomplete", () => {
    const b = (t: string) => Buffer.from(t).toString("base64");
    assert.deepEqual(parseRegistryOutput(`v:${b("AllowedModules")}:MultiString:${b("A")},${b("ß")}\r\nv:${b("x")}:Key:\r\nEND\r\n`), [{ name: "AllowedModules", kind: "MultiString", data: ["A", "ß"] }, { name: "x", kind: "Key", data: [] }]);
    assert.deepEqual(parseRegistryOutput("END"), []);
    for (const bad of ["", "Access denied", `v:${b("A")}:String:${b("x")}`]) assert.throws(() => parseRegistryOutput(bad));
  });

  it("compares names with patterns", () => {
    const allowed = (name: string, r: Rules) => isModuleAllowed(name, r);
    assert.deepEqual(["Pester", "pester", "PesterX", "Company.Tools", "CompanyXTools"].map((n) => allowed(n, { allowedModules: ["Pester", "Company.*"] })), [true, true, false, true, false]);
    assert.equal(allowed("Company.Old", { allowedModules: ["Company.*"], blockedModules: ["*.Old"] }), false);
    assert.equal(allowed("Any", {}), true);
    assert.deepEqual(["5.1", "7.5.9", "7.6.0", "7.10.0"].map((v) => isPowerShellAllowed(v, rules)), [true, false, true, true]);
  });

  it("marks forbidden entries at their place, with the contact", () => {
    const { config } = parseConfig(yaml);
    assert.ok(config);
    assert.throws(() => checkRules(config, rules), code("BLOCKED_BY_COMPANY", /7\.4\.1 is too old.*7\.6\.0.*it@example\.com/));
    assert.doesNotThrow(() => checkRules(config, {}));
    assert.deepEqual(problemsOf(yaml, undefined, rules).map((p) => [p.start.line + 1, p.start.column + 1, p.message.split(" ")[0]]), [[4, 23, "PowerShell"], [8, 5, "Old.Module"]]);
    const [inherited] = problemsOf("version: 1\ntools:\n  powershell: [\"5.1\"]\n", yaml, rules);
    assert.match(inherited?.message ?? "", /^In winspace\.yaml: Old\.Module is blocked/);
    assert.equal(problemsOf("version: 1\nnope: 1\n", yaml, rules)[0]?.start.line, 1);
  });

  it("can forbid modules from folders", () => {
    const text = `${yaml}    Company.Common: { version: "1.0", path: ../x }\n`;
    assert.deepEqual(problemsOf(text, undefined, { allowModulesFromPath: true }), []);
    const [problem, more] = problemsOf(text, undefined, { allowModulesFromPath: false, contactText: "Ask IT" });
    assert.match(problem?.message ?? "", /^Company\.Common comes from a folder.*Ask IT$/);
    assert.deepEqual([problem?.start.line, more], [8, undefined]);
    // The lists of names count for them too
    assert.match(problemsOf(text, undefined, { blockedModules: ["Company.*"] })[0]?.message ?? "", /blocked/);
  });

  it("can limit the repositories", () => {
    const text = (address: string) => `version: 1\nname: x\ntools:\n  powershell: ["5.1"]\npowershell:\n  repositories:\n    company: ${JSON.stringify(address)}\n  dependencies:\n    Pester: "6.3.0"\n`;
    const lines = (address: string, ...allowedRepositories: string[]) => problemsOf(text(address), undefined, { allowedRepositories }).map((p) => p.start.line + 1);
    const azure = "https://pkgs.example.com/org/*";
    assert.deepEqual(lines("https://pkgs.example.com/org/feed/index.json", azure, "psgallery"), []);
    assert.deepEqual(lines("https://pkgs.example.com/org/feed/index.json", azure), [9], "the Gallery must be named");
    // Not only the beginning of the text counts
    for (const other of ["https://pkgs.example.com/org/../evil/index.json", "https://pkgs.example.com/org/%2e%2e/evil/index.json", "https://pkgs.example.com.evil.example/org/index.json", "http://pkgs.example.com/org/feed", "../packages"]) assert.deepEqual(lines(other, azure, "PSGallery"), [7], other);
    const share = "\\\\server\\modules";
    assert.deepEqual([share, `${share}\\`, `${share}\\x`, `${share}\\..\\other`].map((a) => lines(a, share, "PSGallery").length), [0, 0, 1, 1]);
    assert.deepEqual(parseRules([value("AllowedRepositories", "PSGallery", azure, share, "D:\\packages")]).allowedRepositories?.length, 4);
    for (const bad of ["*", "example.com", "https://*", "packages"]) assert.throws(() => parseRules([value("AllowedRepositories", bad)]), code("RULES_INVALID"), bad);
  });

  it("asks the Gallery for nothing if it is not allowed", async () => {
    const http = new HttpClient();
    await new CompanyRules(http, () => Promise.resolve({ allowedRepositories: ["https://a.example"], contactText: "Ask IT" })).read();
    await assert.rejects(http.getText(`${GALLERY_ADDRESS}/Search()?x`), code("BLOCKED_BY_COMPANY", /PowerShell Gallery is not among.*Ask IT/));
  });

  it("applies in the form, but lets forbidden entries be removed", () => {
    const set = (name: string) => applyForm(yaml, { op: "set", path: ["powershell", "dependencies", name], value: "1.0" }, undefined, rules);
    assert.throws(() => set("Old.Other"), code("CONFIG_INVALID", /blocked by a rule/));
    assert.match(set("New"), /New: "1\.0"/);
    const after = applyForm(yaml, { op: "remove", path: ["powershell", "dependencies", "Old.Module"] }, undefined, rules);
    assert.deepEqual(readForm(after, { file: "", rules }).problems.map((p) => p.line), [3]);
  });

  it("tells others only when something has changed", async () => {
    let answer: Rules = {};
    const company = new CompanyRules(new HttpClient(), () => Promise.resolve(answer));
    let changes = 0;
    company.onChange(() => changes++);
    await company.read();
    answer = rules;
    await company.read();
    await company.read();
    assert.deepEqual([changes, company.current], [1, rules]);
    assert.equal(describeRules({}), "None");
    assert.match(describeRules(rules), /old\.\*.*7\.6\.0.*it@example/);
  });

  it("has a template for administrators with the same rules", () => {
    const read = (file: string) => readFileSync(new URL(`../../../policies/${file}`, import.meta.url), "utf8");
    const [admx, adml] = [read("WinSpace.admx"), read("en-US/WinSpace.adml")];
    assert.deepEqual([...admx.matchAll(/valueName="(\w+)"/g)].map((m) => m[1]), [...RULE_NAMES]);
    for (const [, kind, id = ""] of admx.matchAll(/\$\((string|presentation)\.(\w+)\)/g)) assert.ok(adml.includes(`<${kind ?? ""} id="${id}"`), id);
  });
});

describe("mirrors", () => {
  it("replace the public addresses completely", async () => {
    const asked: string[] = [];
    const server = http.createServer((q, r) => {
      asked.push(q.url ?? "");
      if (q.url?.startsWith("/n/missing")) r.statusCode = 404;
      r.end("ok");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const client = new HttpClient({ allowHttpFor: ["127.0.0.1"] });
      client.mirrors = mirrorsOf({ galleryMirror: `${base}/n`, powershellMirror: `${base}/p`, nodeMirror: `${base}/d`, pythonMirror: `${base}/y`, gitMirror: `${base}/g` });
      for (const a of [`${GALLERY_ADDRESS}/package/Pester/6.3.0`, `${POWERSHELL_ADDRESS}/v7.6.11/hashes.sha256`, POWERSHELL_LTS, `${NODE_ADDRESS}/v24.24.0/SHASUMS256.txt`, `${PYTHON_ADDRESS}/index-windows.json`, `${GIT_ADDRESS}/v1/a.zip`, `${GIT_RELEASES}/v1`, GIT_LATEST]) assert.equal(await client.getText(a), "ok");
      assert.deepEqual(asked, ["/n/package/Pester/6.3.0", "/p/v7.6.11/hashes.sha256", "/p/lts.json", "/d/v24.24.0/SHASUMS256.txt", "/y/index-windows.json", "/g/v1/a.zip", "/g/v1/release.json", "/g/latest.json"]);
      // No way back to the public address
      await assert.rejects(client.getText(`${GALLERY_ADDRESS}/missing`), code("DOWNLOAD_FAILED", /127\.0\.0\.1/));
      assert.equal(client.publicAddress(`${base}/n/FindPackagesById?x`), `${GALLERY_ADDRESS}/FindPackagesById?x`);
      assert.equal(client.publicAddress(`${base}/nothing`), `${base}/nothing`);
    } finally {
      server.close();
    }
  });
});

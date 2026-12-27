import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { parseConfig } from "../../src/core/config.ts";
import { windowsModules } from "../../src/core/environment.ts";
import { HttpClient } from "../../src/core/http.ts";
import { emptyLock, type Lock } from "../../src/core/lock.ts";
import { moduleHandler, serveModuleRequests, type Handler } from "../../src/core/moduleRequests.ts";
import { copyFolderModules, hashFolder } from "../../src/core/folderModules.ts";
import { addModule, checkModules, installModules } from "../../src/core/modules.ts";
import type { Prepared } from "../../src/core/prepare.ts";
import { enterSpaceArguments, readManifest, resolvePowerShell, type Shell } from "../../src/core/powershell.ts";
import { run } from "../../src/core/processes.ts";
import type { Rules } from "../../src/core/rules.ts";
import { createSpace, type Space } from "../../src/core/space.ts";
import { removeTree } from "../../src/core/removeTree.ts";
import { checkSystemModules, CORE_MODULES, linkSystemModules, skipUnlisted } from "../../src/core/systemModules.ts";
import { code } from "./expect.ts";
import { makeZip } from "./zip.ts";

const windows = process.platform === "win32";
const scripts = path.resolve(import.meta.dirname, "../../scripts");

/** Every PowerShell of this computer. WINSPACE_PWSH names one outside of PATH. */
function findShells(): Shell[] {
  const shells: Shell[] = [];
  const system = path.join(process.env.SystemRoot ?? "", "System32", "WindowsPowerShell", "v1.0");
  if (windows) shells.push({ edition: "5.1", version: "5.1", file: path.join(system, "powershell.exe"), systemModules: [windowsModules(process.env.SystemRoot)] });
  const candidates = [process.env.WINSPACE_PWSH, ...(process.env.PATH ?? "").split(path.delimiter).map((d) => path.join(d, windows ? "pwsh.exe" : "pwsh"))];
  for (const candidate of candidates) {
    try {
      if (!candidate) continue;
      const file = realpathSync(candidate); // often a link on Linux
      shells.push({ edition: "7", version: "7", file, systemModules: [path.join(path.dirname(file), "Modules"), ...(windows ? [windowsModules(process.env.SystemRoot)] : [])] });
      break;
    } catch {
      // not in this folder
    }
  }
  return shells;
}
const shells = findShells();

/** name -> version -> dependencies as [name, range] */
let gallery: Record<string, Record<string, [string, string][]>>;
let requests: string[];
let server: http.Server, galleryAddress: string;
let tmp: string, project: string, space: Space;

function nupkg(name: string, version: string, dependencies: [string, string][]): Buffer {
  return makeZip([
    { name: "[Content_Types].xml", content: "x" }, { name: "_rels/.rels", content: "x" }, { name: "package/services/metadata/a.psmdcp", content: "x" },
    { name: `${name}.nuspec`, content: `<package><metadata><id>${name}</id><version>${version}</version><dependencies>${dependencies.map(([n, v]) => `<dependency id="${n}" version="${v}"/>`).join("")}</dependencies></metadata></package>` },
    { name: `${name}.psd1`, content: `@{ RootModule = '${name}.psm1'; ModuleVersion = '${version}'; GUID = '${crypto.randomUUID()}'; FunctionsToExport = '*'; RequiredModules = @(${dependencies.map(([n]) => `'${n}'`).join(",")}) }` },
    { name: `${name}.psm1`, content: `function Get-${name.replace(/\W/g, "")} { '${name} ${version}' }` },
    { name: "sub%2Bdir/data.txt", content: "x" },
  ]);
}

before(async () => {
  server = http.createServer((q, r) => {
    const [, , asked = "", version] = (q.url ?? "").split("/");
    requests.push(`${asked}${version ? ` ${version}` : ""}`);
    const name = Object.keys(gallery).find((n) => n.toLowerCase() === asked.toLowerCase());
    const versions = name ? gallery[name] ?? {} : {};
    const found = version ?? Object.keys(versions).at(-1) ?? "";
    const dependencies = versions[found];
    if (!name || !dependencies) return r.writeHead(404).end();
    r.end(nupkg(name, found, dependencies));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  galleryAddress = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
beforeEach(async () => {
  requests = [];
  gallery = {};
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "win space ä-")));
  project = path.join(tmp, "my project");
  await fs.mkdir(path.join(project, "App"), { recursive: true });
  space = await createSpace(path.join(tmp, "root"), { kind: "session", project, tools: [], env: {} });
});
afterEach(async () => {
  await space.dispose();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
});

const fakeShell: Shell = { edition: "7", version: "7.6.11", file: "", systemModules: [] };
async function install(dependencies: Record<string, string>, { lock = emptyLock(), use = [fakeShell], module, rules = {}, system, locked }: { system?: string[]; lock?: Lock; locked?: string; use?: Shell[]; module?: string; rules?: Rules } = {}) {
  const list = Object.entries(dependencies).map(([n, v]) => `    ${n}: "${v}"\n`).join("");
  const { config, problems } = parseConfig(`version: 1\nname: x\ntools:\n  powershell: ["7.6.11"]\npowershell:\n${module ? `  module: ${module}\n` : ""}${system ? `  systemModules: [${system.join(", ")}]\n` : ""}  dependencies:${list ? `\n${list}` : " {}\n"}`);
  assert.deepEqual(problems, []);
  assert.ok(config);
  const entries = await installModules({ space, config, shells: use, scripts, http: new HttpClient({ allowHttpFor: ["127.0.0.1"] }), rules, lock, galleryAddress, ...(locked !== undefined && { locked }) });
  return { entries, versions: Object.fromEntries(Object.entries(entries).map(([n, e]) => [n, e.version])) };
}
const folders = async () => (await fs.readdir(space.paths.modules)).sort();

describe("installModules", () => {
  it("asks for nothing that a locked file does not name", async () => {
    gallery = { A: { "1.0.0": [["B", "1.0.0"]], "1.1.0": [] }, B: { "1.0.0": [], "2.0.0": [] } };
    const { entries } = await install({ A: "1.0.0" });
    const { A, B } = entries;
    assert.ok(A && B && "url" in B);
    const fresh = async () => {
      await space.dispose();
      space = await createSpace(path.join(tmp, "root"), { kind: "session", project, tools: [], env: {} });
      requests = [];
    };
    const cases: [string, Lock["powershellModules"], RegExp, string[]][] = [
      ["1.0.0", {}, /winspace\.lock does not match the configuration: A 1\.0\.0 from .* for winspace\.yaml is needed, but the file does not name it.*without --locked/, []],
      ["1.1.0", { A, B }, /A 1\.1\.0 .* the file names version 1\.0\.0/, []],
      ["1.0.0", { A: { ...A, repository: "https://other.example" }, B }, /names version 1\.0\.0 from https:\/\/other\.example/, []],
      ["1.0.0", { A: { version: "1.0.0", path: "../A", sha256: B.sha256 }, B }, /names version 1\.0\.0 from \.\.\/A/, []],
    ];
    for (const [version, powershellModules, message, asked] of cases) {
      await fresh();
      await assert.rejects(install({ A: version }, { lock: { tools: {}, powershellModules }, locked: "winspace.lock" }), code("LOCK_OUTDATED", message));
      assert.deepEqual(requests, asked);
    }
  });

  it("loads modules with their dependencies and leaves out the packaging", async () => {
    gallery = { A: { "1.0.0": [["B", "[1.0,2.0)"], ["C", ""]] }, B: { "1.0": [], "1.5": [] }, C: { "3.0": [], "4.0": [] } };
    const { entries, versions } = await install({ a: "1.0.0" });
    // Lowest version for B, newest for C, because nothing limits it
    assert.deepEqual(versions, { A: "1.0.0", B: "1.0", C: "4.0" });
    assert.deepEqual(await folders(), ["A", "B", "C"]);
    assert.deepEqual((await fs.readdir(path.join(space.paths.modules, "A"))).sort(), ["A.psd1", "A.psm1", "sub+dir"]);
    assert.deepEqual({ ...entries.C, sha256: "" }, { version: "4.0", repository: galleryAddress, url: `${galleryAddress}/package/C/4.0`, sha256: "" });
  });

  it("keeps what the lock file names, but loads it again", async () => {
    gallery = { A: { "1.0": [["B", "1.0"]] }, B: { "1.0": [], "1.7": [] } };
    const old = { version: "1.7", repository: galleryAddress, url: `${galleryAddress}/package/B/1.7` };
    // makeZip uses a new GUID each time, so the checksum of B cannot fit
    await assert.rejects(install({ A: "1.0" }, { lock: { tools: {}, powershellModules: { B: { ...old, sha256: "0".repeat(64) } } } }), code("CHECKSUM_MISMATCH"));
    assert.deepEqual(requests, ["A 1.0", "B 1.7"]);
  });

  it("ignores an entry of the lock file that does not fit any more", async () => {
    gallery = { A: { "1.0": [["B", "2.0"]] }, B: { "1.0": [], "2.0": [] } };
    const lock = { tools: {}, powershellModules: { B: { version: "1.0", repository: galleryAddress, url: "http://x", sha256: "0".repeat(64) } } };
    assert.equal((await install({ A: "1.0" }, { lock })).versions.B, "2.0");
  });

  it("finds one version for all and drops what is not needed then", async () => {
    gallery = { A: { "1.0": [["C", "1.0"]] }, B: { "1.0": [["C", "1.2"]] }, C: { "1.0": [["Old", ""]], "1.2": [] }, Old: { "1.0": [] } };
    assert.deepEqual((await install({ A: "1.0", B: "1.0" })).versions, { A: "1.0", B: "1.0", C: "1.2" });
    assert.deepEqual(await folders(), ["A", "B", "C"]);
  });

  it("stops before it loads a module that the company blocks, also behind others and in the lock file", async () => {
    gallery = { A: { "1.0": [["B", "1.0"]] }, B: { "1.0": [] } };
    const lock = { tools: {}, powershellModules: { B: { version: "1.0", repository: galleryAddress, url: `${galleryAddress}/package/B/1.0`, sha256: "0".repeat(64) } } };
    for (const rules of [{ blockedModules: ["b"] }, { allowedModules: ["A"] }]) {
      requests = [];
      await assert.rejects(install({ A: "1.0" }, { lock, rules }), code("BLOCKED_BY_COMPANY", /B, which A 1\.0 needs, is blocked/));
      assert.deepEqual(requests, ["A 1.0"]);
      assert.deepEqual(await folders(), []);
    }
  });

  it("copes with modules that need each other", async () => {
    gallery = { A: { "1.0": [["B", "1.0"]] }, B: { "1.0": [["A", "1.0"]] } };
    assert.deepEqual((await install({ A: "1.0" })).versions, { A: "1.0", B: "1.0" });
  });

  it("explains conflicts", async () => {
    gallery = { A: { "1.0": [["C", "[1.0]"]] }, B: { "1.0": [["C", "[2.0]"]] }, C: { "1.0": [], "2.0": [] }, D: { "1.0": [["C", "2.0"]] } };
    await assert.rejects(install({ A: "1.0", B: "1.0" }), code("MODULE_CONFLICT", /A 1\.0 needs version 1\.0, B 1\.0 needs version 2\.0/));
    await assert.rejects(install({ D: "1.0", C: "1.0" }), code("MODULE_CONFLICT", /D 1\.0 needs C in at least 2\.0, but winspace\.yaml names 1\.0/));
  });

  it("names what does not exist and who needs it", async () => {
    gallery = { A: { "1.0": [["Gone", "1.0"]] } };
    await assert.rejects(install({ A: "9.0" }), code("VERSION_NOT_FOUND", /A 9\.0 .*winspace\.yaml/));
    await assert.rejects(install({ A: "1.0" }), code("VERSION_NOT_FOUND", /Gone 1\.0 .*needed by A 1\.0/));
  });

  it("does not load what every PowerShell of the space brings along", async () => {
    gallery = { A: { "1.0": [["Sys", "1.0"], ["OnlySeven", ""]] }, OnlySeven: { "1.0": [] }, Sys: { "1.0": [] } };
    const [five, seven] = [path.join(tmp, "5"), path.join(tmp, "7")];
    for (const f of [path.join(five, "Sys"), path.join(seven, "Sys"), path.join(seven, "OnlySeven")]) await fs.mkdir(f, { recursive: true });
    const use: Shell[] = [{ ...fakeShell, edition: "5.1", systemModules: [five] }, { ...fakeShell, systemModules: [seven] }];
    assert.deepEqual((await install({ A: "1.0" }, { use })).versions, { A: "1.0", OnlySeven: "1.0" });
  });
});

/** A space with these modules, as it is after the start. */
async function prepare(dependencies: Record<string, string>, use = [fakeShell]): Promise<Prepared> {
  const { entries } = await install(dependencies, { use });
  const list = Object.entries(dependencies).map(([n, v]) => `    ${n}: "${v}"\n`).join("");
  const { config } = parseConfig(`version: 1\nname: x\ntools:\n  powershell: ["7.6.11"]\npowershell:\n  module: App/App.psd1\n${list && `  dependencies:\n${list}`}`);
  assert.ok(config);
  await fs.mkdir(path.join(space.paths.root, "requests"), { recursive: true });
  return { profile: "", config, space, shells: use, lock: { tools: {}, powershellModules: entries }, added: {} };
}
const handlerFor = (prepared: Prepared, { rules = {}, log = [] }: { rules?: Rules; log?: string[] } = {}): Handler =>
  moduleHandler({ prepared, scripts, http: new HttpClient({ allowHttpFor: ["127.0.0.1"] }), readRules: () => Promise.resolve(rules), log: (t) => log.push(t), galleryAddress });

describe("modules added in a terminal", () => {
  const { signal } = new AbortController();
  it("come with what they need and change nothing that is there", async () => {
    gallery = { A: { "1.0": [["B", "1.0"]] }, B: { "1.0": [], "2.0": [] }, New: { "3.0": [["B", ""], ["C", "1.0"]] }, C: { "1.0": [] }, Other: { "1.0": [["B", "2.0"]] } };
    const prepared = await prepare({ A: "1.0" });
    const log: string[] = [];
    const handle = handlerFor(prepared, { log });
    assert.deepEqual(await handle({ name: "new", version: "3.0" }, signal), [{ name: "C", version: "1.0" }, { name: "New", version: "3.0" }]);
    assert.deepEqual(await folders(), ["A", "B", "C", "New"]);
    assert.deepEqual(Object.keys(prepared.added), ["C", "New"]);
    assert.match(log.at(-1) ?? "", /C 1\.0, New 3\.0 .*not configured/);
    await assert.rejects(handle({ name: "Other", version: "1.0" }, signal), code("MODULE_CONFLICT", /needs B 2\.0, but this space already contains 1\.0/));
    await assert.rejects(handle({ name: "New", version: "4.0" }, signal), code("VERSION_NOT_FOUND"));
    assert.deepEqual(await folders(), ["A", "B", "C", "New"]);
    requests = [];
    assert.deepEqual(await handle({ name: "new" }, signal), [{ name: "New", version: "3.0" }]);
    assert.deepEqual(await handle({ name: "a" }, signal), [{ name: "A", version: "1.0" }]);
    await assert.rejects(handle({ name: "A", version: "2.0" }, signal), code("MODULE_CONFLICT", /winspace\.yaml names A 1\.0/));
    await assert.rejects(handle({ name: "App", version: "2.0" }, signal), code("MODULE_CONFLICT", /module of this project/));
    await assert.rejects(handle({ name: "Pester", version: "5.7.1" }, signal), code("MODULE_INVALID", /only Pester 6/));
    assert.deepEqual(requests, []);
  });

  it("follow the rules of the company, before anything is asked for", async () => {
    gallery = { A: { "1.0": [["B", "1.0"]] }, B: { "1.0": [] } };
    const prepared = await prepare({});
    requests = [];
    await assert.rejects(handlerFor(prepared, { rules: { allowedModules: ["Pester"] } })({ name: "A", version: "1.0" }, signal), code("BLOCKED_BY_COMPANY"));
    assert.deepEqual(requests, []);
    await assert.rejects(handlerFor(prepared, { rules: { blockedModules: ["B"] } })({ name: "A", version: "1.0" }, signal), code("BLOCKED_BY_COMPANY", /B, which A 1\.0 needs/));
    assert.deepEqual(await folders(), []);
  });

  it("answers requests in order and refuses what it does not understand", async () => {
    const folder = path.join(space.paths.root, "requests");
    await fs.mkdir(folder);
    const seen: unknown[] = [];
    const stop = serveModuleRequests(space.paths.root, (r) => {
      seen.push(r);
      return Promise.resolve([{ name: r.name, version: "1" }]);
    }, 10);
    const ask = async (text: string): Promise<string> => {
      const id = crypto.randomUUID().replaceAll("-", "");
      await fs.writeFile(path.join(folder, `${id}.new`), text);
      await fs.rename(path.join(folder, `${id}.new`), path.join(folder, `${id}.json`));
      for (;;) {
        const answer = await fs.readFile(path.join(folder, `${id}.answer`), "utf8").catch(() => undefined);
        if (answer !== undefined) return answer;
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    assert.equal(await ask('{"name":"A","version":""}'), '{"modules":[{"name":"A","version":"1"}]}');
    for (const [text, reason] of [["{", /JSON/], ['{"name":"../x"}', /not the name/], ['{"name":"A","version":"[1,2]"}', /exact version/]] as const) assert.match(await ask(text), reason);
    assert.deepEqual(seen, [{ name: "A" }]);
    stop();
  });

  it("are the only difference that the check at the start accepts", async () => {
    gallery = { A: { "1.0": [] } };
    await install({ A: "1.0" });
    await checkModules(space, ["a"]);
    await assert.rejects(checkModules(space, []), code("MODULES_DIFFER", /not expected: A/));
    await fs.mkdir(path.join(space.paths.modules, "X"));
    await assert.rejects(checkModules(space, ["A", "B"]), code("MODULES_DIFFER", /missing: B; not expected: X/));
  });
});

describe("a list of system modules", () => {
  it("adds nothing that is not named", async () => {
    gallery = { A: { "1.0": [["B", "1.0"], ["Sys", ""]] }, B: { "1.0": [] } };
    await fs.mkdir(path.join(tmp, "7", "Sys"), { recursive: true });
    const use: Shell[] = [{ ...fakeShell, systemModules: [path.join(tmp, "7")] }];
    await assert.rejects(install({ A: "1.0" }, { use, system: ["Sys"] }), code("MODULE_NOT_LISTED", /A 1\.0 needs B \(at least 1\.0\)/));
    assert.deepEqual(requests, ["A 1.0"]);
    assert.deepEqual((await install({ A: "1.0", B: "1.0" }, { use, system: ["Sys"] })).versions, { A: "1.0", B: "1.0" });
  });

  it("links only named modules and the three that PowerShell needs", async () => {
    const source = path.join(tmp, "windows");
    for (const name of [...CORE_MODULES, "Dism", "Storage"]) await fs.mkdir(path.join(source, name), { recursive: true });
    await linkSystemModules(path.join(tmp, "system"), ["dism"], source);
    assert.deepEqual((await fs.readdir(path.join(tmp, "system"))).sort(), ["Dism", ...CORE_MODULES]);
    await removeTree(path.join(tmp, "system"));
    assert.equal((await fs.readdir(source)).length, 5);
  });

  it("leaves unnamed modules out of PowerShell 7", () => {
    const names = ["pwsh.exe", "Modules/README", "Modules/ThreadJob/x.psd1", "Modules/PSReadLine/x.dll", "Modules/cimcmdlets/a/b", "Modules/Microsoft.PowerShell.Utility/x.psd1"];
    assert.deepEqual(names.filter(skipUnlisted(["CimCmdlets"], true)), ["Modules/ThreadJob/x.psd1"]);
    assert.deepEqual(names.filter(skipUnlisted([], false)), ["Modules/ThreadJob/x.psd1", "Modules/PSReadLine/x.dll", "Modules/cimcmdlets/a/b"]);
  });

  it("stops for names that no PowerShell has", async () => {
    for (const f of ["5/Old", "7/New"]) await fs.mkdir(path.join(tmp, f), { recursive: true });
    const use: Shell[] = [{ ...fakeShell, version: "5.1", systemModules: [path.join(tmp, "5")] }, { ...fakeShell, systemModules: [path.join(tmp, "7")] }];
    const log: string[] = [];
    await checkSystemModules(["old", "New"], use, true, (t) => log.push(t));
    assert.deepEqual(log, ["The system module old does not exist in PowerShell 7.6.11", "The system module New does not exist in PowerShell 5.1"]);
    await assert.rejects(checkSystemModules(["Typo"], use, true), code("MODULE_NOT_AVAILABLE", /Typo .*5\.1 or 7\.6\.11/));
    // A test in 5.1 does not contain 7, which can have the module
    await checkSystemModules(["New"], use.slice(0, 1), false);
  });
});

describe("resolvePowerShell", () => {
  it("reports a version without release", async () => {
    const client = new HttpClient();
    client.getText = () => new HttpClient({ allowHttpFor: ["127.0.0.1"] }).getText(`${galleryAddress}/x/y`);
    await assert.rejects(resolvePowerShell("7.99.0", client), code("VERSION_NOT_FOUND"));
  });
});

assert.ok(!windows || shells.length === 2, "tests on Windows need PowerShell 5.1 and 7");
for (const shell of shells) {
  describe(`in PowerShell ${shell.edition}`, () => {
    const call = async (command: string, module?: string, terminal = false) => {
      const args = enterSpaceArguments(space, shell, scripts, { interactive: terminal, ...(module !== undefined && { module }) }).map((a) => (a === "-NoExit" ? "-NonInteractive" : a));
      // As in a terminal, but with one command after the script
      const at = args.indexOf("-File");
      const quoted = args.slice(at + 1).map((a) => (/^-\w+$/.test(a) ? a : `'${a.replace(/'/g, "''")}'`)).join(" ");
      let output = "";
      const { code: exit } = await run(space, { file: shell.file, args: [...args.slice(0, at), "-Command", `. ${quoted}; ${command}`], cwd: project }, { onOutput: (t) => (output += t) });
      return { exit, output: output.trim() };
    };

    it("loads the module of the project with everything it needs", async () => {
      gallery = { Dep: { "1.0.0": [["Dep.Sub", "[2.0.0,3.0.0)"]] }, "Dep.Sub": { "2.0.0": [] } };
      await fs.writeFile(path.join(project, "App", "App.psd1"), `@{ RootModule = 'App.psm1'; ModuleVersion = '0.1.0'; GUID = '${crypto.randomUUID()}'; FunctionsToExport = '*'
        RequiredModules = @(@{ ModuleName = 'Dep'; ModuleVersion = '1.0.0' }, 'Microsoft.PowerShell.Utility') }`);
      await fs.writeFile(path.join(project, "App", "App.psm1"), "function Get-App { \"$(Get-Dep) $(Get-DepSub)\" }");
      assert.deepEqual((await install({}, { use: [shell], module: "App/App.psd1" })).versions, { Dep: "1.0.0", "Dep.Sub": "2.0.0" });

      const start = Date.now();
      const { output } = await call("Get-App; (Get-Module Dep).ModuleBase; $env:PSModulePath", path.join(project, "App", "App.psd1"));
      const [app, base, modulePath] = output.split(/\r?\n/);
      assert.equal(app, "Dep 1.0.0 Dep.Sub 2.0.0", output);
      assert.equal(base, path.join(space.paths.modules, "Dep"));
      assert.deepEqual(modulePath?.split(path.delimiter), [space.paths.modules, ...shell.systemModules]);
      // Without the early loading of the core modules, 5.1 needs more than 10 seconds
      assert.ok(Date.now() - start < 10_000, `start took ${Date.now() - start} ms`);
    });

    it("loads modules from folders and leaves the folders alone", async () => {
      gallery = { Dep: { "1.0.0": [] }, Internal: { "1.0": [] }, Extra: { "1.0": [["Common", ""]] } };
      const common = path.join(tmp, "Common");
      const versioned = path.join(tmp, "Versioned", "2.0.0");
      await fs.mkdir(path.join(common, "sub"), { recursive: true });
      await fs.mkdir(versioned, { recursive: true });
      const write = (folder: string, name: string, version: string, more = "") => fs.writeFile(path.join(folder, `${name}.psd1`), `@{ RootModule = '${name}.psm1'; ModuleVersion = '${version}'; GUID = '${crypto.randomUUID()}'; FunctionsToExport = '*'; ${more} }`);
      await write(common, "Common", "1.4.0", "RequiredModules = @('Dep', 'Microsoft.PowerShell.Utility')");
      await fs.writeFile(path.join(common, "Common.psm1"), "function Get-Common { \"common $(Get-Dep)\" }");
      await write(versioned, "Versioned", "2.0.0", "PrivateData = @{ PSData = @{ Prerelease = 'beta1' } }");
      await fs.writeFile(path.join(versioned, "Versioned.psm1"), "function Get-Versioned { 'versioned' }");
      await fs.writeFile(path.join(common, "sub", "readonly.txt"), "x");
      await fs.chmod(path.join(common, "sub", "readonly.txt"), 0o444);
      const checksum = await hashFolder(common);

      const load = (dependencies: string, lock = emptyLock(), log: string[] = []) => {
        const { config, problems } = parseConfig(`version: 1\nname: x\ntools:\n  powershell: ["7.6.11"]\npowershell:\n  dependencies:\n${dependencies}`);
        assert.ok(config, JSON.stringify(problems));
        return installModules({ space, config, shells: [shell], scripts, http: new HttpClient({ allowHttpFor: ["127.0.0.1"] }), rules: {}, lock, galleryAddress, log: (t) => log.push(t) });
      };
      const fresh = async () => {
        await space.dispose();
        space = await createSpace(path.join(tmp, "root"), { kind: "session", project, tools: [], env: {} });
      };
      const [c, v, d] = ["    common: { version: \"1.4.0\", path: ../Common }\n", `    Versioned: { version: "2.0.0-beta1", path: ${JSON.stringify(path.dirname(versioned))} }\n`, "    Dep: \"1.0.0\"\n"];
      const entries = await load(c + v + d);
      assert.deepEqual({ ...entries.Common }, { version: "1.4.0", path: "../Common", sha256: checksum });
      assert.deepEqual(Object.keys(entries), ["Common", "Dep", "Versioned"]);
      assert.deepEqual(requests, ["Dep 1.0.0"]);
      assert.equal((await call("Get-Common; Get-Versioned")).output.replace(/\r/g, ""), "common Dep 1.0.0\nversioned");
      assert.equal(await hashFolder(common), checksum);

      // A module added later may need one that came from a folder
      const { config } = parseConfig(`version: 1\nname: x\ntools:\n  powershell: ["7.6.11"]\npowershell:\n  dependencies:\n${c + v + d}`);
      assert.ok(config);
      const added = await addModule({ space, config, shells: [shell], scripts, http: new HttpClient({ allowHttpFor: ["127.0.0.1"] }), rules: {}, lock: { tools: {}, powershellModules: entries }, galleryAddress }, "Extra", "1.0");
      assert.deepEqual(Object.keys(added), ["Extra"]);

      // The name of something that an internal module needs is never sent to the Gallery
      await fresh();
      requests = [];
      await assert.rejects(load(c), code("MODULE_NOT_LISTED", /Common 1\.4\.0 comes from a folder and needs Dep/));
      assert.deepEqual(requests, []);
      await fresh();
      await assert.rejects(load(c.replace("1.4.0", "1.5.0") + d), code("MODULE_VERSION_MISMATCH", /has version 1\.4\.0, but winspace\.yaml names 1\.5\.0/));

      await fresh();
      await fs.writeFile(path.join(common, "sub", "new.txt"), "x");
      const log: string[] = [];
      assert.ok(entries.Common);
      // Without Dep: the Gallery of this test builds a different package each time
      const lock = { tools: {}, powershellModules: { Common: entries.Common } };
      // Only without --locked a changed module from outside the project is accepted
      const { config: only } = parseConfig(`version: 1\nname: x\ntools:\n  powershell: ["7.6.11"]\npowershell:\n  dependencies:\n${c}`);
      assert.ok(only);
      const locked = { config: only, shell, scripts, locked: "winspace.lock" };
      await assert.rejects(copyFolderModules({ ...locked, space, lock: lock.powershellModules }), code("LOCK_OUTDATED", /content of Common .* is not the one in winspace\.lock.*Raise the version/));
      // In the project, Git decides on the content
      await space.dispose();
      space = await createSpace(path.join(tmp, "root"), { kind: "session", project: tmp, tools: [], env: {} });
      const place = path.relative(tmp, common);
      const inside = { ...only, powershell: { ...only.powershell, dependencies: only.powershell.dependencies.map((m) => ({ ...m, source: { kind: "path" as const, path: place } })) } };
      const [copied] = await copyFolderModules({ ...locked, config: inside, space, lock: { Common: { version: "1.4.0", path: place, sha256: checksum } } });
      assert.equal(copied?.info.version, "1.4.0");
      await fresh();
      const again = await load(c + d, lock, log);
      assert.match(log.join("\n"), /Warning: the content of Common .* has changed/);
      assert.notEqual(again.Common?.sha256, checksum);
    });

    it("keeps the modules of the computer out of child processes", { skip: !windows }, async () => {
      const expected = [space.paths.modules, windowsModules(process.env.SystemRoot)];
      const show = "`$env:PSModulePath + '|' + [bool](Get-Command Get-FileHash -ErrorAction SilentlyContinue)";
      const five = path.join(process.env.SystemRoot ?? "", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      const { output } = await call(`& '${five}' -NoProfile -Command "${show}"`);
      assert.equal(output, `${expected.join(";")}|True`);
      let direct = "";
      await run(space, { file: path.join(process.env.SystemRoot ?? "", "System32", "cmd.exe"), args: ["/d", "/c", "powershell", "-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$env:PSModulePath"], cwd: project }, { onOutput: (t) => (direct += t) });
      assert.equal(direct.trim(), expected.join(";"));
      const seven = shells.find((s) => s.edition === "7");
      assert.ok(seven);
      const paths = (await call(`& '${seven.file}' -NoProfile -Command "\`$env:PSModulePath"; Start-Job { $env:PSModulePath } | Receive-Job -Wait`)).output.split(/;|\r?\n/);
      // One folder remains with PowerShell 7, see P01
      const outside = new Set(paths.filter((p) => ![space.paths.root, path.dirname(seven.file), windowsModules(process.env.SystemRoot)].some((known) => p.toLowerCase().startsWith(known.toLowerCase()))));
      assert.deepEqual([...outside], [path.join(process.env.ProgramFiles ?? "", "PowerShell", "Modules")]);
    });

    it("redirects user folders that programs ask Windows for", { skip: !windows }, async () => {
      const names = ["MyDocuments", "ApplicationData", "LocalApplicationData", "Desktop"];
      const { output } = await call(`foreach ($n in '${names.join("','")}') { [Environment]::GetFolderPath($n, 'DoNotVerify') }`);
      const { home } = space.paths;
      // "UserProfile" itself cannot be redirected, see P10
      assert.deepEqual(output.split(/\r?\n/), [path.join(home, "Documents"), path.join(home, "AppData", "Roaming"), path.join(home, "AppData", "Local"), path.join(home, "Desktop")]);
    });

    it("blocks commands that would change modules of the computer", async () => {
      // Stands for the real module, which 5.1 has only as a dependency
      const fake = path.join(space.paths.modules, "PowerShellGet");
      await fs.mkdir(fake);
      await fs.writeFile(path.join(fake, "PowerShellGet.psm1"), "function Install-Module { 'INSTALLED' }\nfunction Find-Module { 'found' }\nSet-Alias inmo Install-Module\nExport-ModuleMember -Function * -Alias *");
      const attempt = (text: string) => `try { ${text} } catch { "$_" }`;
      const { output } = await call([
        attempt("Install-Script X"),
        "Import-Module PowerShellGet", "Find-Module",
        attempt("Install-Module X -Scope AllUsers"), attempt("PowerShellGet\\Install-Module X"), attempt("inmo X"),
        "$null = New-Module { function Get-Inner { Install-Module X } }", attempt("Get-Inner"),
        "function Get-Mocked { 'mocked' }; Set-Alias Install-Module Get-Mocked; Install-Module X; Remove-Item alias:Install-Module",
        "function Install-Module { 'own' }; Install-Module X",
        "Remove-Item function:Install-Module; $ExecutionContext.InvokeCommand.GetCommand('Install-Module', 'All').ModuleName; [bool]$ExecutionContext.InvokeCommand.GetCommand('Install-Script', 'All')",
        "Set-StrictMode -Version Latest; (Get-Item .).Name",
      ].join("; "));
      const lines = output.split(/\r?\n/);
      assert.match(lines[0] ?? "", /^Install-Script is blocked in a space.* Name the module under/, output);
      assert.equal(lines[1], "found");
      for (const i of [2, 3, 4, 5]) assert.match(lines[i] ?? "", /^Install-Module is blocked/, output);
      assert.deepEqual(lines.slice(6), ["mocked", "own", "PowerShellGet", shell.edition === "7" ? "True" : "False", "my project"], output);
      assert.match((await call(attempt("Install-PSResource X"), undefined, true)).output, /Install-SpaceModule <name>/);
      const bench = "function f { }; function Measure-Calls { $s = [Diagnostics.Stopwatch]::StartNew(); for ($i = 0; $i -lt 20000; $i++) { f }; $s.ElapsedMilliseconds }; $null = Measure-Calls";
      const times = await call(`${bench}; $with = Measure-Calls; $ExecutionContext.InvokeCommand.PostCommandLookupAction = $null; "$with ms with the block, $(Measure-Calls) ms without"`);
      console.log(`::notice title=${process.env.ImageOS ?? ""} 20000 commands in ${shell.edition}::${times.output}`);
    });

    it("Install-SpaceModule loads a module into the running space", async () => {
      gallery = { Extra: { "1.2.0": [["Extra.Sub", "1.0"]] }, "Extra.Sub": { "1.0": [] } };
      const stop = serveModuleRequests(space.paths.root, handlerFor(await prepare({}, [shell])), 50);
      try {
        const { output } = await call("Install-SpaceModule Extra 1.2.0; Get-Extra; (Get-Module Extra).ModuleBase; try { Install-SpaceModule Nope 1.0 } catch { \"$_\" }", undefined, true);
        assert.match(output, /Extra 1\.2\.0\r?\nExtra\.Sub 1\.0/, output);
        assert.ok(output.includes(path.join(space.paths.modules, "Extra")), output);
        assert.match(output, /Nope 1\.0 does not exist in the PowerShell Gallery/);
      } finally {
        stop();
      }
      assert.deepEqual(await fs.readdir(path.join(space.paths.root, "requests")), []);
      assert.equal((await call("[bool](Get-Command Install-SpaceModule -ErrorAction SilentlyContinue)")).output, "False");
    });

    it("reports a module that cannot be loaded", async () => {
      await fs.writeFile(path.join(project, "App", "App.psm1"), "throw 'broken module'");
      assert.match((await call("", path.join(project, "App", "App.psm1"))).output, /broken module/);
    });

    it("reads manifests", async () => {
      const file = path.join(project, "App", "ä.psd1");
      await fs.writeFile(file, "\ufeff@{ ModuleVersion = '1.2'; RequiredModules = @('A', @{ ModuleName='B'; ModuleVersion='1.0'; MaximumVersion='2.0' }, @{ ModuleName='C'; RequiredVersion='3.0' }) }");
      assert.deepEqual(await readManifest(space, shell, scripts, file), {
        version: "1.2",
        required: [{ name: "A", range: {} }, { name: "B", range: { min: "1.0", max: "2.0" } }, { name: "C", range: { min: "3.0", max: "3.0" } }],
      });
      await fs.writeFile(file, "@{ ModuleVersion = '1.2' }");
      assert.deepEqual((await readManifest(space, shell, scripts, file)).required, []);
      await fs.writeFile(file, "@{ broken");
      await assert.rejects(readManifest(space, shell, scripts, file), code("MODULE_INVALID", /cannot be read/));
    });
  });
}

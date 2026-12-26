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
import { installModules } from "../../src/core/modules.ts";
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
async function install(dependencies: Record<string, string>, { lock = emptyLock(), use = [fakeShell], module, rules = {}, system }: { system?: string[]; lock?: Lock; use?: Shell[]; module?: string; rules?: Rules } = {}) {
  const list = Object.entries(dependencies).map(([n, v]) => `    ${n}: "${v}"\n`).join("");
  const { config, problems } = parseConfig(`version: 1\nname: x\ntools:\n  powershell: ["7.6.11"]\npowershell:\n${module ? `  module: ${module}\n` : ""}${system ? `  systemModules: [${system.join(", ")}]\n` : ""}  dependencies:${list ? `\n${list}` : " {}\n"}`);
  assert.deepEqual(problems, []);
  assert.ok(config);
  const entries = await installModules({ space, config, shells: use, scripts, http: new HttpClient({ allowHttpFor: ["127.0.0.1"] }), rules, lock, galleryAddress });
  return { entries, versions: Object.fromEntries(Object.entries(entries).map(([n, e]) => [n, e.version])) };
}
const folders = async () => (await fs.readdir(space.paths.modules)).sort();

describe("installModules", () => {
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
    const call = async (command: string, module?: string) => {
      const args = enterSpaceArguments(space, shell, scripts, { interactive: false, ...(module !== undefined && { module }) });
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

import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { parseConfig } from "../../src/core/config.ts";
import { HttpClient } from "../../src/core/http.ts";
import { emptyLock, type Lock } from "../../src/core/lock.ts";
import { installModules } from "../../src/core/modules.ts";
import { openRepository } from "../../src/core/repositories.ts";
import type { Rules } from "../../src/core/rules.ts";
import { createSpace, type Space } from "../../src/core/space.ts";
import { startRepository, type Packages } from "../repositoryServer.ts";
import { code } from "./expect.ts";
import { makeZip } from "./zip.ts";

const packages: Packages = {};
const add = (to: Packages, name: string, version: string, needs: string[] = []) => ((to[name] ??= {})[version] = makeZip([
  { name: `${name}.nuspec`, content: `<package><metadata><id>${name}</id><version>${version}</version><dependencies>${needs.map((n) => `<dependency id="${n}" version="1.0.0"/>`).join("")}</dependencies></metadata></package>` },
  { name: `${name}.psd1`, content: `@{ ModuleVersion = '${version}' }` },
]));
for (const v of ["1.0.0", "1.10.0", "1.9.0", "2.0.0-beta1"]) add(packages, "Company.Tools", v);
add(packages, "Company.App", "1.0.0", ["Company.Base"]);
add(packages, "Company.Base", "1.0.0");
add(packages, "Company.Web", "1.0.0", ["Common"]);
add(packages, "Company.Lost", "1.0.0", ["Nowhere"]);
add(packages, "Common", "1.0.0");
const publicPackages: Packages = {};
add(publicPackages, "Company.Base", "1.0.0");
add(publicPackages, "Nowhere", "1.0.0");
add(publicPackages, "Common", "1.0.0");
add(publicPackages, "Public.One", "1.0.0", ["Common"]);

let server: Awaited<ReturnType<typeof startRepository>>, gallery: Awaited<ReturnType<typeof startRepository>>;
let tmp: string, project: string, space: Space;
const http = new HttpClient({ allowHttpFor: ["127.0.0.1"] });
before(async () => {
  server = await startRepository(packages);
  gallery = await startRepository(publicPackages);
});
after(() => {
  server.close();
  gallery.close();
});
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "win space ä-")));
  project = path.join(tmp, "project");
  await fs.mkdir(path.join(tmp, "packages", "company.base", "1.0.0"), { recursive: true });
  await fs.mkdir(project);
  for (const [name, versions] of Object.entries(packages)) {
    for (const [v, content] of Object.entries(versions)) await fs.writeFile(path.join(tmp, "packages", ...(name === "Company.Base" ? ["company.base", v] : []), `${name}.${v}.nupkg`), content);
  }
  // Only looks similar
  await fs.writeFile(path.join(tmp, "packages", "Company.Tools.Extra.9.0.0.nupkg"), "x");
  space = await createSpace(path.join(tmp, "root"), { kind: "session", project, tools: [], env: {} });
  server.asked.length = gallery.asked.length = 0;
});
afterEach(async () => {
  await space.dispose();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
});

const addresses = (): Record<string, string> => ({ v2: server.v2, v3: server.v3, folder: "../packages" });
/** The Gallery of these tests answers only under /package, so everything asked for there is visible. */
async function load(address: string, dependencies: string, { lock = emptyLock(), rules = {} }: { lock?: Lock; rules?: Rules } = {}) {
  const { config, problems } = parseConfig(`version: 1\nname: x\ntools:\n  powershell: ["7.6.11"]\npowershell:\n  repositories: { company: ${JSON.stringify(address)} }\n  dependencies:\n${dependencies}`);
  assert.ok(config, JSON.stringify(problems));
  return installModules({ space, config, shells: [{ edition: "7", version: "7.6.11", file: "", systemModules: [] }], scripts: "", http, rules, lock, galleryAddress: gallery.v2.replace(/\/nuget\/$/, "") });
}
const from = (name: string, version = "1.0.0") => `    ${name}: { version: "${version}", repository: company }\n`;

for (const kind of ["v2", "v3", "folder"]) {
  describe(`repository of the kind ${kind}`, () => {
    it("lists finished versions and finds exact ones", async () => {
      const repository = openRepository("company", addresses()[kind] ?? "", { http, project });
      assert.deepEqual(await repository.versions("company.tools"), ["1.10.0", "1.9.0", "1.0.0"]);
      assert.equal((await repository.find("Company.Tools", "1.0"))?.version, "1.0.0");
      assert.equal((await repository.find("Company.Tools", "2.0.0-beta1"))?.version, "2.0.0-beta1");
      assert.equal(await repository.find("Company.Tools", "3.0.0"), undefined);
    });

    it("loads modules and what they need from the same place", async () => {
      const address = addresses()[kind] ?? "";
      const entries = await load(address, from("Company.App") + from("Company.Tools", "1.10.0"));
      assert.deepEqual(Object.keys(entries), ["Company.App", "Company.Base", "Company.Tools"]);
      for (const e of Object.values(entries)) assert.ok("url" in e && e.repository === address && !e.url.includes(tmp), JSON.stringify(e));
      assert.deepEqual((await fs.readdir(space.paths.modules)).sort(), Object.keys(entries));
      assert.deepEqual(gallery.asked, []);
    });

    it("never looks elsewhere", async () => {
      await assert.rejects(load(addresses()[kind] ?? "", from("Nowhere")), code("VERSION_NOT_FOUND", /does not exist in the repository company/));
      await assert.rejects(load(addresses()[kind] ?? "", from("Company.Lost")), code("MODULE_NOT_LISTED", /Nowhere 1\.0\.0 .*needed by Company\.Lost/));
      assert.deepEqual(gallery.asked, []);
    });

    it("compares with the checksum in the lock file", async () => {
      const address = addresses()[kind] ?? "";
      const entries = await load(address, from("Company.Tools"));
      const changed = Object.fromEntries(Object.entries(entries).map(([n, e]) => [n, { ...e, sha256: "0".repeat(64) }]));
      await assert.rejects(load(address, from("Company.Tools"), { lock: { tools: {}, powershellModules: changed } }), code("CHECKSUM_MISMATCH"));
    });
  });
}

describe("several repositories", () => {
  it("a name that both could mean must be named", async () => {
    const one = '    Public.One: "1.0.0"\n';
    // In any order
    for (const both of [from("Company.Web") + one, one + from("Company.Web")]) await assert.rejects(load(server.v3, both), code("MODULE_NOT_LISTED", /both need Common/));
    const entries = await load(server.v3, from("Company.Web") + one + from("Common"));
    assert.deepEqual(Object.entries(entries).map(([n, e]) => [n, "url" in e && e.repository === server.v3]), [["Common", true], ["Company.Web", true], ["Public.One", false]]);
  });

  it("a place in the lock file outside of the repository is not used", async () => {
    const entries = await load(server.v3, from("Company.Tools"));
    const entry = entries["Company.Tools"];
    assert.ok(entry && "url" in entry);
    const lock = { tools: {}, powershellModules: { "Company.Tools": { ...entry, url: `${gallery.v2}evil.nupkg` } } };
    await space.dispose();
    space = await createSpace(path.join(tmp, "root"), { kind: "session", project, tools: [], env: {} });
    assert.deepEqual(await load(server.v3, from("Company.Tools"), { lock }), entries);
    assert.deepEqual(gallery.asked, []);
    const folder = openRepository("f", "../packages", { http, project });
    assert.deepEqual(["../packages/a.nupkg", "../packages/../x.nupkg", "../packages2/a.nupkg", "C:\\x"].map((u) => folder.owns(u)), [true, false, false, false]);
  });

  it("explains answers that do not fit", async () => {
    const base = server.v3.replace("/v3/index.json", "");
    await assert.rejects(load(`${base}/private/index.json`, from("A")), code("REPOSITORY_LOGIN", /asks for a login/));
    await assert.rejects(load(`${base}/nothing/index.json`, from("A")), code("DOWNLOAD_FAILED", /no repository at/));
    await assert.rejects(load("../missing", from("A")), code("DOWNLOAD_FAILED", /cannot be read \(ENOENT\)/));
  });
});

describe("addresses of repositories", () => {
  const problem = (address: string) => parseConfig(`version: 1\nname: x\ntools:\n  powershell: ["5.1"]\npowershell:\n  repositories: { company: ${JSON.stringify(address)} }\n`).problems[0]?.message;
  it("never contain a login", () => {
    for (const ok of ["https://a.example/index.json", "\\\\server\\share", "../packages", "D:\\packages"]) assert.equal(problem(ok), undefined, ok);
    assert.match(problem("https://me:secret@a.example/nuget") ?? "", /must not contain a login/);
    assert.match(problem("https://a.example/nuget?token=x") ?? "", /must not contain "\?"/);
    assert.match(problem("ftp://a.example") ?? "", /https/);
  });
});

import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { runPester } from "../../src/core/pester.ts";
import { openRepository } from "../../src/core/repositories.ts";
import { GALLERY_ADDRESS } from "../../src/core/sources.ts";
import { hashFile, Store } from "../../src/core/store.ts";
import { code } from "../unit/expect.ts";
import { startRepository } from "../repositoryServer.ts";

const scripts = path.resolve(import.meta.dirname, "../../scripts");
const NUGET = "https://api.nuget.org/v3/index.json";

it("real repositories of both versions answer", async () => {
  const options = { http: new HttpClient(), project: "" };
  const v2 = openRepository("a", `${GALLERY_ADDRESS}/`, options);
  assert.ok((await v2.versions("InvokeBuild")).includes("5.12.0"));
  assert.match((await v2.find("invokebuild", "5.12.0"))?.url ?? "", /^https:/);
  const v3 = openRepository("b", NUGET, options);
  assert.ok((await v3.versions("Newtonsoft.Json")).includes("13.0.3"));
  const tmp = await fs.mkdtemp(path.join(tmpdir(), "ws-"));
  try {
    const { file, sha256 } = await new Store(tmp, options.http).get({ url: (await v3.find("Newtonsoft.Json", "13.0.3"))?.url ?? "" });
    assert.equal(await hashFile(file), sha256);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

it("a public feed of Azure Artifacts works, and GitHub Packages is recognized as one with a login", async () => {
  const options = { http: new HttpClient(), project: "" };
  const azure = openRepository("azure", "https://pkgs.dev.azure.com/dnceng/public/_packaging/dotnet-public/nuget/v3/index.json", options);
  const versions = await azure.versions("Newtonsoft.Json");
  assert.ok(versions.includes("13.0.3"), versions.join());
  const { body } = await azure.open((await azure.find("Newtonsoft.Json", "13.0.3"))?.url ?? "");
  body.destroy();
  assert.equal(body.statusCode, 200);
  await assert.rejects(openRepository("github", "https://nuget.pkg.github.com/harpf/index.json", options).versions("Any"), code("REPOSITORY_LOGIN"));
});

for (const version of ["5.1", "7.6.11"]) {
  it(`modules from all kinds of repositories work in PowerShell ${version}`, { skip: process.platform !== "win32" }, async () => {
    const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
    // A real package, as Publish-Module builds it
    const { file } = await new Store(tmp, new HttpClient()).get({ url: `${GALLERY_ADDRESS}/package/InvokeBuild/5.12.0` });
    const content = await fs.readFile(file);
    const server = await startRepository({ InvokeBuild: { "5.12.0": content } });
    try {
      for (const [kind, address] of Object.entries({ v2: server.v2, v3: server.v3, folder: "..\\packages", gallery: GALLERY_ADDRESS })) {
        const project = path.join(tmp, kind);
        await fs.mkdir(project);
        await fs.mkdir(path.join(tmp, "packages"), { recursive: true });
        await fs.writeFile(path.join(tmp, "packages", "InvokeBuild.5.12.0.nupkg"), content);
        await fs.writeFile(path.join(project, "winspace.yaml"), `version: 1\nname: x\ntools:\n  powershell: ["5.1", "7.6.11"]\npowershell:\n  repositories: { company: ${JSON.stringify(address)} }\n  dependencies:\n    Pester: "6.3.0"\n    InvokeBuild: { version: "5.12.0", repository: company }\n`);
        const test = path.join(project, "A.Tests.ps1");
        await fs.writeFile(test, "Describe 'A' { It 'loads it' { (Get-Command Invoke-Build).Module.Version | Should -Be '5.12.0'; (Get-Command Invoke-Build).Module.ModuleBase | Should -BeLike \"$env:WINSPACE*\" } }");
        let output = "";
        const report = await runPester({ project, profile: "", root: path.join(tmp, "root"), scripts, http: new HttpClient({ allowHttpFor: ["127.0.0.1"] }), readRules: () => Promise.resolve({}), log: console.log, version, files: [test] },
          { signal: new AbortController().signal, onOutput: (t) => (output += t), onStep: () => undefined });
        assert.deepEqual([report.errors, report.tests.map((t) => t.result)], [[], ["passed"]], kind + JSON.stringify(report) + output);
        const lock = JSON.parse(await fs.readFile(path.join(project, "winspace.lock"), "utf8")) as { powershellModules: Record<string, { repository: string }> };
        assert.equal(lock.powershellModules.InvokeBuild?.repository, address);
      }
      assert.ok(server.asked.some((a) => a.startsWith("/flat")) && server.asked.some((a) => a.startsWith("/files")));
    } finally {
      server.close();
      await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
    }
  });
}

import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parseConfig } from "../../src/core/config.ts";
import { createModule, findModules, isModuleName, KNOWN_VERSIONS, newestVersions, proposeConfig } from "../../src/core/generator.ts";
import type { HttpClient } from "../../src/core/http.ts";
import { code } from "./expect.ts";

const versions = { powershell: "7.6.99", pester: "6.9.9" };
let tmp: string, project: string;
const write = async (file: string, text: string | Buffer) => {
  await fs.mkdir(path.dirname(path.join(project, file)), { recursive: true });
  await fs.writeFile(path.join(project, file), text);
};
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "win space ä-")));
  project = path.join(tmp, "my project");
  await fs.mkdir(project);
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

describe("findModules", () => {
  it("finds manifests and what they run in, but no other files", async () => {
    await write("src/deep/App.psd1", "@{\r\n  ModuleVersion = '1.0'\r\n  # CompatiblePSEditions = @('Core')\r\n}");
    await write("Root.psd1", Buffer.from("\uFEFF@{\n'ModuleVersion' = '1.0'\nCompatiblePSEditions = @(\n 'Core'\n)\n}", "utf16le"));
    await write("Desk/Desk.psd1", "@{ \nModuleVersion = '1.0'\nCompatiblePSEditions = 'Desktop'\n}");
    await write("New/New.psd1", "@{ \nModuleVersion = '1.0'\nPowerShellVersion = '7.4'\n}");
    await write("Old/Old.psd1", "@{ \nModuleVersion = '7.1'\nPowerShellVersion = '5.1'\n}");
    for (const f of ["en-US/Text.psd1"]) await write(f, "@{ Hello = 'x' }");
    for (const f of ["tests/Fake.psd1", "node_modules/a/a.psd1", ".git/b.psd1", "a/b/c/d/e/f.psd1"]) await write(f, "@{\nModuleVersion = '1.0'\n}");
    assert.deepEqual(await findModules(project), [
      { manifest: "Root.psd1", editions: ["7"] },
      { manifest: "Desk/Desk.psd1", editions: ["5.1"] },
      { manifest: "New/New.psd1", editions: ["7"] },
      { manifest: "Old/Old.psd1", editions: ["5.1", "7"] },
      { manifest: "src/deep/App.psd1", editions: ["5.1", "7"] },
    ]);
  });
});

describe("proposeConfig", () => {
  it("is valid and contains what was found", async () => {
    await write("Tests/A.Tests.ps1", "");
    const { config } = parseConfig(await proposeConfig(project, versions, { manifest: "My #1 App/App.psd1", editions: ["7"] }));
    assert.equal(config?.name, "my-project");
    assert.deepEqual(config?.tools.powershell, ["7.6.99"]);
    assert.equal(config?.powershell.module, "My #1 App/App.psd1");
    assert.equal(config?.powershell.tests, "Tests");
    assert.deepEqual(config?.powershell.dependencies.map((d) => `${d.name} ${d.version}`), ["Pester 6.9.9"]);
  });
  it("works without a module", async () => {
    const { config } = parseConfig(await proposeConfig(project, versions));
    assert.deepEqual([config?.tools.powershell, config?.powershell.module, config?.powershell.tests], [["5.1", "7.6.99"], undefined, undefined]);
  });
});

describe("createModule", () => {
  it("creates a module that is found again", async () => {
    const module = await createModule(project, "Log.Reader");
    assert.deepEqual(await findModules(project), [module]);
    assert.deepEqual((await fs.readdir(project)).sort(), ["Log.Reader", "tests"]);
  });
  it("writes nothing if one file exists", async () => {
    await write("tests/App.Tests.ps1", "mine");
    await assert.rejects(createModule(project, "App"), code("FILE_EXISTS", /Nothing was created/));
    assert.deepEqual(await fs.readdir(project), ["tests"]);
  });
  it("refuses names that could leave the folder or break a script", async () => {
    assert.deepEqual(["App", "My.App_2", "1a", "a'b", "../x", "a b", "", "a."].map(isModuleName), [true, true, false, false, false, false, false, false]);
    await assert.rejects(createModule(project, "../x"), code("MODULE_INVALID"));
  });
});

describe("newestVersions", () => {
  const ask = (powershell: string | Error, pester: string | Error, log: string[] = []) => {
    const http = { getText: (url: string) => {
      const answer = url.includes("Pester") ? pester : powershell;
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    } } as unknown as HttpClient;
    return newestVersions(http, (t) => log.push(t));
  };
  it("reads the answers of the servers", async () => {
    assert.deepEqual(await ask('{"ReleaseTag": "v7.8.1"}', "<d:Version>6.10.0</d:Version>"), { powershell: "7.8.1", pester: "6.10.0" });
  });
  it("takes the known versions without a network, for old answers and for an unsupported Pester", async () => {
    const log: string[] = [];
    assert.deepEqual(await ask(new Error("offline"), new Error("offline"), log), KNOWN_VERSIONS);
    assert.equal(log.length, 2);
    assert.deepEqual(await ask('{"ReleaseTag":"v7.4.1"}', "<d:Version>7.0.0</d:Version>"), KNOWN_VERSIONS);
    assert.deepEqual(await ask("<html>login</html>", ""), KNOWN_VERSIONS);
  });
});

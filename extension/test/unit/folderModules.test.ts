import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { copyFolderModules, hashFolder, proposeFolderModule } from "../../src/core/folderModules.ts";
import { copyFolder } from "../../src/core/moduleCopy.ts";
import { createSpace } from "../../src/core/space.ts";
import { parseConfig } from "../../src/core/config.ts";
import { code } from "./expect.ts";

let tmp: string, project: string, common: string;
const manifest = (version: string, more = "") => `@{\r\n  ModuleVersion = '${version}'\r\n  ${more}\r\n}`;
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "win space ä-")));
  [project, common] = [path.join(tmp, "project"), path.join(tmp, "Company.Common")];
  await fs.mkdir(project);
  await fs.mkdir(common);
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 }));

describe("proposal for a module from a folder", () => {
  it("reads name and version from the manifest", async () => {
    await fs.writeFile(path.join(common, "Company.Common.psd1"), Buffer.from(`\uFEFF${manifest("1.4.0", "PrivateData = @{ PSData = @{\r\n Prerelease = 'beta1' } }")}`, "utf16le"));
    await fs.writeFile(path.join(common, "Strings.psd1"), "@{ A = 'x' }");
    assert.deepEqual(await proposeFolderModule(project, common), { name: "Company.Common", version: "1.4.0-beta1", path: "../Company.Common" });
  });

  it("takes the newest folder of versions", async () => {
    for (const v of ["1.9.0", "1.10.0"]) {
      await fs.mkdir(path.join(common, v));
      await fs.writeFile(path.join(common, v, "Company.Common.psd1"), manifest(v));
    }
    assert.equal((await proposeFolderModule(project, "../Company.Common", "company.common")).version, "1.10.0");
  });

  it("explains what is missing", async () => {
    await assert.rejects(proposeFolderModule(project, common), code("MODULE_INVALID", /No module manifest/));
    await assert.rejects(proposeFolderModule(project, path.join(tmp, "nothing")), code("MODULE_INVALID", /does not exist/));
    for (const n of ["A", "B"]) await fs.writeFile(path.join(common, `${n}.psd1`), manifest("1.0"));
    await assert.rejects(proposeFolderModule(project, common), code("MODULE_INVALID", /several modules: A, B/));
  });
});

describe("copy of a folder", () => {
  it("never contains itself and has the same checksum everywhere", async () => {
    await fs.writeFile(path.join(common, "a.txt"), "a");
    await assert.rejects(copyFolder(tmp, path.join(project, "copy")), code("MODULE_INVALID", /contains the folder of the spaces/));
    await copyFolder(common, path.join(project, "copy"));
    assert.equal(await hashFolder(common), await hashFolder(path.join(project, "copy")));
    await fs.rename(path.join(common, "a.txt"), path.join(common, "b.txt"));
    assert.notEqual(await hashFolder(common), await hashFolder(path.join(project, "copy")));
  });

  it("names a folder that is missing or not a module", async () => {
    const space = await createSpace(path.join(tmp, "root"), { kind: "session", project, tools: [], env: {} });
    const load = (folder: string) => {
      const { config } = parseConfig(`version: 1\nname: x\ntools:\n  powershell: ["5.1"]\npowershell:\n  dependencies:\n    Company.Common: { version: "1.4.0", path: ${JSON.stringify(folder)} }\n`);
      assert.ok(config);
      return copyFolderModules({ space, config, shell: { edition: "5.1", version: "5.1", file: "", systemModules: [] }, scripts: "", lock: {} });
    };
    await assert.rejects(load("../missing"), code("MODULE_INVALID", /missing does not exist/));
    await assert.rejects(load("../Company.Common"), code("MODULE_INVALID", /neither Company\.Common\.psd1 nor a folder 1\.4\.0/));
    await space.dispose();
  });
});

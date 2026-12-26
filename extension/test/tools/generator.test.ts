import assert from "node:assert/strict";
import { it } from "node:test";
import { moduleVersions, searchModules } from "../../src/core/gallery.ts";
import { newestVersions } from "../../src/core/generator.ts";
import { HttpClient } from "../../src/core/http.ts";
import { resolvePowerShell } from "../../src/core/powershell.ts";

it("the newest versions can be asked for and exist", async () => {
  const http = new HttpClient();
  const log: string[] = [];
  const versions = await newestVersions(http, (t) => log.push(t));
  console.log(`::notice title=newest versions::${JSON.stringify(versions)}`);
  // Any entry means that a server did not give a usable answer
  assert.deepEqual(log, []);
  assert.match((await resolvePowerShell(versions.powershell, http)).url, /win-x64\.zip$/);
  const raw = await http.getText("https://aka.ms/pwsh-buildinfo-lts");
  console.log(`::notice title=lts answer::${raw.slice(0, 300).replace(/\s+/g, " ")}`);
});

it("the PowerShell Gallery answers searches as expected", async () => {
  const http = new HttpClient();
  const found = await searchModules(http, "Pester");
  const pester = found.find((m) => m.name === "Pester");
  assert.ok(pester && pester.description.length > 10 && pester.authors !== "" && pester.downloads > 1000, JSON.stringify(found.slice(0, 3)));
  const versions = await moduleVersions(http, "Pester");
  assert.ok(versions.includes("6.3.0") && versions.includes("6.0.0"), versions.join());
  assert.ok(versions.every((v) => v.startsWith("6.")));
  // More than one page
  const many = await moduleVersions(http, "Az.Accounts");
  assert.ok(many.length > 40, String(many.length));
  assert.deepEqual(await moduleVersions(http, "WinSpace.Does.Not.Exist"), []);
  console.log(`::notice title=gallery::${found.length} results, Pester ${versions.length}, Az.Accounts ${many.length} versions`);
});

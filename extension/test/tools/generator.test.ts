import assert from "node:assert/strict";
import { it } from "node:test";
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

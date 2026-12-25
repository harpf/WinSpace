// Temporary: which command makes Import-Module Pester slow in 5.1?
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { parseConfig } from "../../src/core/config.ts";
import { HttpClient } from "../../src/core/http.ts";
import { emptyLock } from "../../src/core/lock.ts";
import { installModules } from "../../src/core/modules.ts";
import { enterSpaceArguments, shellsOf } from "../../src/core/powershell.ts";
import { run } from "../../src/core/processes.ts";
import { createSpace } from "../../src/core/space.ts";

it("spike", { skip: process.platform !== "win32" }, async () => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws-")));
  const scripts = path.resolve(import.meta.dirname, "../../scripts");
  const { config } = parseConfig("version: 1\nname: x\ntools:\n  powershell: [\"5.1\"]\npowershell:\n  dependencies:\n    Pester: \"5.7.1\"\n");
  const S = "$env:SystemRoot\\System32\\WindowsPowerShell\\v1.0\\Modules";
  const variants: Record<string, string> = {
    warmup: "", log: "", security: `Import-Module '${S}\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1' -Global;`.replace(/'/g, '"'),
    normalPath: `$env:PSModulePath = "$env:WINSPACE\\modules;${S}";`,
  };
  for (const [name, before] of Object.entries(variants)) {
    const space = await createSpace(path.join(tmp, "root"), { kind: "test", project: tmp, tools: [], env: {} });
    const shells = await shellsOf(space, ["5.1"]);
    await installModules({ space, config: config!, shells, scripts, http: new HttpClient(), lock: emptyLock() });
    const args = enterSpaceArguments(space, shells[0]!, scripts, { interactive: false });
    const at = args.indexOf("-File");
    const quoted = args.slice(at + 1).map((a) => (/^-\w+$/.test(a) ? a : `'${a}'`)).join(" ");
    const file = path.join(tmp, "spike.ps1");
    await fs.writeFile(file, `. ${quoted}
${before}
$global:s = [Diagnostics.Stopwatch]::StartNew(); $global:l = [Collections.ArrayList]::new(); $global:last = 'start'; $global:t = 0
$ExecutionContext.InvokeCommand.PreCommandLookupAction = { param($n, $e) $now = $global:s.ElapsedMilliseconds; if ($now - $global:t -gt 60) { [void]$global:l.Add("$($global:last)=$($now - $global:t)") }; $global:last = $n; $global:t = $now }
Import-Module Pester
$ExecutionContext.InvokeCommand.PreCommandLookupAction = $null
[Console]::Out.WriteLine("total $($global:s.ElapsedMilliseconds): " + ($global:l -join ', ') + ", $($global:last)")`);
    let out = "";
    await run(space, { file: shells[0]!.file, args: [...args.slice(0, at), "-File", file], cwd: tmp }, { onOutput: (t) => (out += t) });
    console.log(`::notice title=${process.env.ImageOS} ${name}::${out.trim().slice(0, 700)}`);
    await space.dispose();
  }
});

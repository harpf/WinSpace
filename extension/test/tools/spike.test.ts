// Temporary: what makes 5.1 slow, and what helps?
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
  const { config } = parseConfig("version: 1\nname: x\ntools:\n  powershell: [\"5.1\"]\npowershell:\n  dependencies:\n    Pester: \"5.7.1\"\n    PowerShellGet: \"2.2.5\"\n");
  const variants: [string, string, string][] = [
    ["base1", "", ""], ["base2", "", ""],
    ["none", "$global:PSModuleAutoLoadingPreference = 'None';", "$global:PSModuleAutoLoadingPreference = 'All';"],
    ["qualified", "$global:PSModuleAutoLoadingPreference = 'ModuleQualified';", "$global:PSModuleAutoLoadingPreference = 'All';"],
    ["base3", "", ""],
  ];
  for (const [name, before, after] of variants) {
    const space = await createSpace(path.join(tmp, "root"), { kind: "test", project: tmp, tools: [], env: {} });
    const shells = await shellsOf(space, ["5.1"]);
    await installModules({ space, config: config!, shells, scripts, http: new HttpClient(), lock: emptyLock() });
    const args = enterSpaceArguments(space, shells[0]!, scripts, { interactive: false });
    const at = args.indexOf("-File");
    const quoted = args.slice(at + 1).map((a) => (/^-\w+$/.test(a) ? a : `'${a}'`)).join(" ");
    const file = path.join(tmp, "spike.ps1");
    await fs.writeFile(file, `$global:s = [Diagnostics.Stopwatch]::StartNew(); $global:l = [Collections.ArrayList]::new(); $global:last = 'enter'; $global:t = 0
$ExecutionContext.InvokeCommand.PreCommandLookupAction = { param($n, $e) $now = $global:s.ElapsedMilliseconds; if ($now - $global:t -gt 250) { [void]$global:l.Add("$($global:last)>$n=$($now - $global:t)") }; $global:last = $n; $global:t = $now }
. ${quoted}
$a = $s.ElapsedMilliseconds
${before}
$m = @(); foreach ($x in 'PackageManagement','PowerShellGet','Pester') { $q = $s.ElapsedMilliseconds; try { Import-Module $x -ErrorAction Stop } catch { $m += "ERR $_" }; $m += "$x $($s.ElapsedMilliseconds - $q)" }
${after}
$q = $s.ElapsedMilliseconds; $null = Get-Command Get-Nothing -ErrorAction SilentlyContinue; $u = $s.ElapsedMilliseconds - $q
$ExecutionContext.InvokeCommand.PreCommandLookupAction = $null
[Console]::Out.WriteLine("RES enter $a | " + ($m -join ' | ') + " | unknown $u | " + ($global:l -join ', '))`);
    let out = "";
    const start = Date.now();
    await run(space, { file: shells[0]!.file, args: [...args.slice(0, at), "-File", file], cwd: tmp }, { onOutput: (t) => (out += t) });
    console.log(`SPIKE ${name} total ${Date.now() - start} ${out.trim().slice(0, 1500)}`);
    await space.dispose();
  }
});

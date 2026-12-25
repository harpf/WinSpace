// Temporary: what makes the first command in 5.1 slow?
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
  const steps: Record<string, string> = {
    enter: "", pester: "Import-Module Pester", listAvailable: "$null = Get-Module -ListAvailable Pester", unknown: "$null = Get-Command Get-Nothing -ErrorAction SilentlyContinue",
    psget: "Import-Module PowerShellGet", security: "$null = Get-ExecutionPolicy", cim: "$null = Get-CimInstance Win32_OperatingSystem",
  };
  for (const [name, command] of Object.entries(steps)) {
    const space = await createSpace(path.join(tmp, "root"), { kind: "test", project: tmp, tools: [], env: {} });
    const shells = await shellsOf(space, ["5.1"]);
    await installModules({ space, config: config!, shells, scripts, http: new HttpClient(), lock: emptyLock() });
    const args = enterSpaceArguments(space, shells[0]!, scripts, { interactive: false });
    const at = args.indexOf("-File");
    const quoted = args.slice(at + 1).map((a) => (/^-\w+$/.test(a) ? a : `'${a}'`)).join(" ");
    let out = "";
    await run(space, { file: shells[0]!.file, args: [...args.slice(0, at), "-Command", `$s = [Diagnostics.Stopwatch]::StartNew(); . ${quoted}; $a = $s.ElapsedMilliseconds; ${command}; $b = $s.ElapsedMilliseconds; ${command}; "$a, then $($b - $a), again $($s.ElapsedMilliseconds - $b) ms"`], cwd: tmp }, { onOutput: (t) => (out += t) });
    console.log(`::notice title=${process.env.ImageOS} 5.1 ${name}::${out.trim().slice(0, 300)}`);
    await space.dispose();
  }
});

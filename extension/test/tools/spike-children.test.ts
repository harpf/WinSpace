// Temporary, for package 1.8: which modules do child processes of a space see?
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { powerShellSetup, resolvePowerShell, shellsOf } from "../../src/core/powershell.ts";
import { run } from "../../src/core/processes.ts";
import { createSpace } from "../../src/core/space.ts";
import { Store } from "../../src/core/store.ts";

it("spike", { skip: process.platform !== "win32" }, async () => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws-")));
  const http = new HttpClient();
  const archive = await new Store(path.join(tmp, "root"), http).get(await resolvePowerShell("7.6.11", http));
  const sys = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0";
  const show = "$env:PSModulePath + ' ## ' + [bool](Get-Command Get-FileHash -ErrorAction SilentlyContinue) + ' ## ' + $PROFILE.CurrentUserCurrentHost";
  const variants: Record<string, (space: Awaited<ReturnType<typeof createSpace>>, pwsh: string) => Promise<string>> = {
    // Value of PSModulePath before the child starts
    plain: (s, p) => Promise.resolve(`${s.paths.modules};${p}\\Modules;${sys}\\Modules`),
    // 5.1 takes the value as it is if its own folder is not in it; another spelling could be enough
    dotted: (s, p) => Promise.resolve(`${s.paths.modules};${p}\\Modules;${sys}\\.\\Modules`),
    config: async (s, p) => {
      await fs.writeFile(path.join(p, "powershell.config.json"), JSON.stringify({ PSModulePath: s.paths.modules }));
      return `${s.paths.modules};${p}\\Modules;${sys}\\.\\Modules`;
    },
  };
  for (const [name, variant] of Object.entries(variants)) {
    const space = await createSpace(path.join(tmp, "root"), { kind: "test", project: tmp, tools: [powerShellSetup(archive.file)], env: {} });
    const [five, seven] = await shellsOf(space, ["5.1", "7.6.11"]);
    const value = await variant(space, path.dirname(seven!.file));
    for (const parent of [five!, seven!]) for (const child of [five!, seven!]) {
      const cmd = `$env:PSModulePath = '${value}'; & '${child.file}' -NoProfile -Command "${show.replace(/\$/g, "`$")}"`;
      let out = "";
      await run(space, { file: parent.file, args: ["-NoProfile", "-Command", cmd], cwd: tmp }, { onOutput: (t) => (out += t) });
      console.log(`::notice title=${process.env.ImageOS} ${name} ${parent.edition}->${child.edition}::${out.trim().split(space.paths.root).join("<SPACE>").replace(/\r?\n/g, " | ")}`);
    }
    if (name === "config") {
      let out = "";
      await run(space, { file: seven!.file, args: ["-NoProfile", "-Command", `$env:PSModulePath = '${value}'; Start-Job { $env:PSModulePath } | Receive-Job -Wait`], cwd: tmp }, { onOutput: (t) => (out += t) });
      console.log(`::notice title=${process.env.ImageOS} job 7::${out.trim().split(space.paths.root).join("<SPACE>")}`);
    }
    await space.dispose();
  }
});

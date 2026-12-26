import * as fs from "node:fs/promises";
import * as path from "node:path";
import { windowsModules } from "./environment.ts";
import { WinSpaceError } from "./errors.ts";
import type { Shell } from "./powershell.ts";

/** "powershell.systemModules": with a list, only these modules of Windows and PowerShell exist in a space. */

/** PowerShell does not work without them. */
export const CORE_MODULES = ["Microsoft.PowerShell.Management", "Microsoft.PowerShell.Security", "Microsoft.PowerShell.Utility"];
/** Editing of the command line. PowerShell 7 loads it by itself in terminals. */
const LINE_EDITOR = "PSReadLine";
/** Names in the archive of PowerShell 7, for suggestions only. */
const IN_SEVEN = ["CimCmdlets", "Microsoft.PowerShell.Archive", "Microsoft.PowerShell.Diagnostics", "Microsoft.PowerShell.Host", "Microsoft.PowerShell.PSResourceGet", "Microsoft.PowerShell.ThreadJob", "Microsoft.WSMan.Management", "PackageManagement", "PowerShellGet", "PSDiagnostics"];

const lower = (names: string[]) => new Set(names.map((n) => n.toLowerCase()));

/** For the archive of PowerShell 7: true for files of modules that the list does not name. They never reach the space. */
export function skipUnlisted(list: string[], terminals: boolean): (name: string) => boolean {
  const allowed = lower([...CORE_MODULES, ...list, ...(terminals ? [LINE_EDITOR] : [])]);
  return (name) => {
    const module = /^Modules\/([^/]+)\//i.exec(name)?.[1];
    return module !== undefined && !allowed.has(module.toLowerCase());
  };
}

/** Fills a new folder with one junction for each listed module of Windows. */
export async function linkSystemModules(folder: string, list: string[], source = windowsModules(process.env.SystemRoot)): Promise<void> {
  await fs.mkdir(folder);
  const allowed = lower([...CORE_MODULES, ...list]);
  for (const name of await fs.readdir(source).catch(() => [])) {
    // resolve: a junction needs the plain spelling of the folder
    if (allowed.has(name.toLowerCase())) await fs.symlink(path.resolve(source, name), path.join(folder, name), "junction");
  }
}

/** Stops for a module that no PowerShell has. "complete" is false if the space has only some of the configured versions. */
export async function checkSystemModules(list: string[], shells: Shell[], complete: boolean, log?: (text: string) => void): Promise<void> {
  const found = await Promise.all(shells.map(async (shell) => ({ shell, names: lower((await Promise.all(shell.systemModules.map((f) => fs.readdir(f).catch(() => [])))).flat()) })));
  for (const name of list) {
    const without = found.filter((f) => !f.names.has(name.toLowerCase())).map((f) => f.shell.version);
    if (without.length === 0) continue;
    if (complete && without.length === shells.length) {
      throw new WinSpaceError("MODULE_NOT_AVAILABLE", `The system module ${name} does not exist on this computer in PowerShell ${without.join(" or ")}. Check its name under "powershell.systemModules". Some modules exist only on servers or after installing a Windows feature; modules of the PowerShell Gallery belong under "powershell.dependencies".`);
    }
    log?.(`The system module ${name} does not exist in PowerShell ${without.join(" and ")}`);
  }
}

/** Names to choose from. */
export async function systemModuleNames(): Promise<string[]> {
  const names = await fs.readdir(windowsModules(process.env.SystemRoot), { withFileTypes: true }).then((all) => all.filter((e) => e.isDirectory()).map((e) => e.name), () => []);
  const hidden = lower([...CORE_MODULES, LINE_EDITOR]);
  const result = new Map([...IN_SEVEN, ...names].map((n) => [n.toLowerCase(), n]));
  return [...result.values()].filter((n) => !hidden.has(n.toLowerCase())).sort((a, b) => a.localeCompare(b, "en"));
}

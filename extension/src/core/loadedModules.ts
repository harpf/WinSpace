import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { Space } from "./space.ts";

/** What Invoke-Tests.ps1 reports about a module that was loaded at some time of a test run. */
export interface RawModule {
  name: string;
  version: string;
  path: string;
  /** Loaded only by another module. */
  nested: boolean;
}

export interface LoadedModule {
  name: string;
  version: string;
  path: string;
  /** "system": belongs to Windows or PowerShell. "outside": from anywhere else on the computer. */
  origin: "space" | "system" | "project" | "outside";
}

const isInside = (file: string, folder: string): boolean => {
  const relative = path.relative(folder, file);
  return relative !== "" && !path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..";
};

/** The real place, so that a link in the space does not hide a module from outside. Files can be gone by now. */
const real = (file: string): Promise<string> => fs.realpath(file).catch(() => path.resolve(file));

/** Must run while the space still exists. */
export async function classifyModules(raw: RawModule[], space: Pick<Space, "paths" | "project">, windows = process.env.SystemRoot ?? "C:\\Windows"): Promise<LoadedModule[]> {
  // The assemblies of the system modules of 5.1 are in the last two
  const system = [path.join(space.paths.root, "tools"), path.join(windows, "System32", "WindowsPowerShell"), path.join(windows, "Microsoft.NET"), path.join(windows, "assembly")];
  const folders = ([["system", system], ["space", [space.paths.root]], ["project", [space.project]]] as const).flatMap(([origin, list]) => list.map((folder) => ({ origin, folder })));
  const known = await Promise.all(folders.map(async (f) => ({ ...f, resolved: await real(f.folder) })));
  const found = new Map<string, LoadedModule & { nested: boolean }>();
  for (const m of raw) {
    const file = await real(m.path);
    const origin = known.find((k) => isInside(file, k.resolved) || isInside(file, k.folder))?.origin ?? "outside";
    const key = file.toLowerCase();
    const old = found.get(key);
    found.set(key, { name: m.name, version: m.version, path: file, origin, nested: m.nested && (old?.nested ?? true) });
  }
  const all = [...found.values()];
  const main = new Set(all.filter((m) => !m.nested).map((m) => path.dirname(m.path).toLowerCase()));
  return all
    // Parts of a module that is listed anyway
    .filter((m) => !m.nested || (m.origin !== "system" && !main.has(path.dirname(m.path).toLowerCase())))
    .sort((a, b) => a.name.localeCompare(b.name, "en"))
    .map(({ name, version, path: file, origin }) => ({ name, version, path: file, origin }));
}

/** Lines for the log. */
export function describeModules(modules: LoadedModule[]): string[] {
  return modules.map((m) => `Loaded: ${m.name} ${m.version} (${m.origin}), ${m.path}`);
}

/** Undefined if every module is from an expected place. */
export function outsideWarning(modules: LoadedModule[]): string | undefined {
  const outside = modules.filter((m) => m.origin === "outside");
  if (outside.length === 0) return undefined;
  return `Tests loaded modules of this computer that do not belong to the space, so they can behave differently elsewhere: ${outside.map((m) => `${m.name} ${m.version} (${m.path})`).join(", ")}. Name them under "powershell.dependencies" and load them by their name.`;
}

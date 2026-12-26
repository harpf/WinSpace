import * as fs from "node:fs/promises";
import * as path from "node:path";
import { PESTER_EXAMPLE, PESTER_MAJOR } from "./config.ts";
import { WinSpaceError } from "./errors.ts";
import { moduleVersions, STABLE } from "./gallery.ts";
import type { HttpClient } from "./http.ts";
import { addModule } from "./modules.ts";
import type { ScriptFolder } from "./powershell.ts";
import type { Prepared } from "./prepare.ts";
import { blockedModule, isModuleAllowed, type Rules } from "./rules.ts";

/**
 * "Install-SpaceModule" in a terminal. The terminal only leaves a file in the space; WinSpace
 * loads the module, so that the same checks and rules count as at the start.
 */

export const REQUEST_FOLDER = "requests";

export interface ModuleRequest {
  name: string;
  /** Default: the newest one. */
  version?: string;
}

interface Answer {
  error?: string;
  modules?: { name: string; version: string }[];
}

export type Handler = (request: ModuleRequest, signal: AbortSignal) => Promise<{ name: string; version: string }[]>;

function parseRequest(text: string): ModuleRequest {
  const { name, version } = JSON.parse(text.replace(/^\uFEFF/, "")) as { name?: unknown; version?: unknown };
  if (typeof name !== "string" || !/^[A-Za-z0-9_][\w.-]*$/.test(name)) throw new WinSpaceError("MODULE_INVALID", "This is not the name of a module.");
  if (version === undefined || version === null || version === "") return { name };
  if (typeof version !== "string" || !STABLE.test(version)) throw new WinSpaceError("MODULE_INVALID", "Name an exact version such as 1.2.3.");
  return { name, version };
}

/** Answers requests one after the other until the returned function is called. */
export function serveModuleRequests(spaceFolder: string, handle: Handler, intervalMs = 500): () => void {
  const folder = path.join(spaceFolder, REQUEST_FOLDER);
  const control = new AbortController();
  const { signal } = control;
  const answer = async (id: string): Promise<void> => {
    const file = path.join(folder, `${id}.json`);
    let result: Answer;
    try {
      const text = await fs.readFile(file, "utf8");
      // Shows the terminal that somebody is working on it
      await fs.rm(file);
      result = { modules: await handle(parseRequest(text), signal) };
    } catch (e) {
      result = { error: e instanceof Error ? e.message : String(e) };
    }
    if (signal.aborted) return;
    await fs.writeFile(path.join(folder, `${id}.tmp`), JSON.stringify(result), { flag: "wx" });
    await fs.rename(path.join(folder, `${id}.tmp`), path.join(folder, `${id}.answer`));
  };
  // No fs.watch: it keeps the folder open, so that Windows could not move it to "trash"
  const look = async (): Promise<void> => {
    const names = await fs.readdir(folder).catch(() => []);
    for (const name of names) {
      const id = /^([0-9a-f]{32})\.json$/.exec(name)?.[1];
      if (id !== undefined && !signal.aborted) await answer(id).catch(() => undefined);
    }
    if (!signal.aborted) setTimeout(() => void look(), intervalMs).unref();
  };
  void look();
  return () => control.abort(new Error("The space ends."));
}

/** Loads a module that is not in winspace.yaml into a running space. */
export function moduleHandler({ prepared, scripts, http, readRules, log, galleryAddress }: { prepared: Prepared; scripts: ScriptFolder; http: HttpClient; readRules: () => Promise<Rules>; log: (text: string) => void; galleryAddress?: string }): Handler {
  return async ({ name, version }, signal) => {
    const { space, config, shells, lock, added } = prepared;
    const same = (n: string) => n.toLowerCase() === name.toLowerCase();
    const listed = config.powershell.dependencies.find((d) => same(d.name));
    // Before any request: the name can be internal
    if (listed) {
      if (version === undefined || version === listed.version) return [{ name: listed.name, version: listed.version }];
      throw new WinSpaceError("MODULE_CONFLICT", `winspace.yaml names ${listed.name} ${listed.version}. Change the version there and renew the space.`);
    }
    const own = config.powershell.module;
    if (own !== undefined && same(path.basename(own).replace(/\.ps[dm]1$/i, ""))) throw new WinSpaceError("MODULE_CONFLICT", `${name} is the module of this project.`);
    const rules = await readRules();
    if (!isModuleAllowed(name, rules)) throw blockedModule(name, rules);
    const present = { ...lock.powershellModules, ...added };
    const there = Object.entries(present).find(([n]) => same(n));
    if (there && version === undefined) return [{ name: there[0], version: there[1].version }];
    const wanted = version ?? (await moduleVersions(http, name, signal))[0];
    if (wanted === undefined) throw new WinSpaceError("VERSION_NOT_FOUND", `The PowerShell Gallery has no module ${name} in a version that WinSpace supports.`);
    if (same("Pester") && wanted.split(".")[0] !== PESTER_MAJOR) throw new WinSpaceError("MODULE_INVALID", `WinSpace supports only Pester ${PESTER_MAJOR}, for example ${PESTER_EXAMPLE}.`);
    const modules = await addModule({ space, config, shells, scripts, http, rules, lock: { tools: {}, powershellModules: present }, signal, log, ...(galleryAddress !== undefined && { galleryAddress }) }, name, wanted);
    Object.assign(added, modules);
    const names = Object.entries(modules).map(([n, m]) => ({ name: n, version: m.version }));
    if (names.length > 0) log(`${names.map((m) => `${m.name} ${m.version}`).join(", ")} was added in a terminal. It is not configured, so the next space does not have it`);
    return names.length > 0 ? names : [{ name, version: wanted }];
  };
}

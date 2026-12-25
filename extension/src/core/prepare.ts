import * as fs from "node:fs/promises";
import * as path from "node:path";
import { CONFIG_FILE, parseConfig, type Config } from "./config.ts";
import { WinSpaceError } from "./errors.ts";
import type { HttpClient } from "./http.ts";
import { loadLocked, readLock, writeLock, type Lock } from "./lock.ts";
import { installModules } from "./modules.ts";
import { powerShellSetup, resolvePowerShell, shellsOf, type ScriptFolder, type Shell } from "./powershell.ts";
import { errorCode } from "./removeTree.ts";
import { createSpace, type Space, type ToolSetup } from "./space.ts";
import { Store } from "./store.ts";

export interface PrepareInput {
  project: string;
  /** Folder for spaces and archives. */
  root: string;
  scripts: ScriptFolder;
  http: HttpClient;
  log: (text: string) => void;
}

export interface Prepared {
  config: Config;
  space: Space;
  shells: Shell[];
}

export async function readConfig(project: string): Promise<Config> {
  let text: string;
  try {
    text = await fs.readFile(path.join(project, CONFIG_FILE), "utf8");
  } catch (e) {
    if (errorCode(e) === "ENOENT") throw new WinSpaceError("CONFIG_INVALID", `${CONFIG_FILE} does not exist in ${project}.`, { cause: e });
    throw e;
  }
  const { config, problems } = parseConfig(text);
  if (config) return config;
  const [first] = problems;
  const more = problems.length > 1 ? ` (and ${problems.length - 1} more)` : "";
  throw new WinSpaceError("CONFIG_INVALID", `${CONFIG_FILE}, line ${(first?.start.line ?? 0) + 1}: ${first?.message ?? "not valid"}${more}`);
}

/** Settings that are valid, but that this version cannot carry out. Ignoring them would mislead. */
export function unsupported(config: Config): string[] {
  const { tools, powershell } = config;
  return [
    ...(["node", "python", "git"] as const).filter((t) => tools[t] !== undefined).map((t) => `tools.${t}`),
    ...(powershell.systemModules === "all" ? [] : ["a list under powershell.systemModules"]),
    ...powershell.dependencies.filter((d) => d.source.kind === "path").map((d) => `"path" of ${d.name}`),
    ...(Object.keys(powershell.repositories).length > 0 ? ["powershell.repositories"] : []),
    ...(config.clean.length > 0 ? ["clean"] : []),
    ...(config.setup.length > 0 ? ["setup"] : []),
  ];
}

/** Carries out all steps from winspace.yaml to a usable space. Nothing stays behind after an error. */
export async function prepareSpace({ project, root, scripts, http, log }: PrepareInput, { signal, onStep }: { signal: AbortSignal; onStep: (step: string) => void }): Promise<Prepared> {
  const step = async <T>(name: string, action: () => Promise<T>): Promise<T> => {
    signal.throwIfAborted();
    onStep(name);
    const start = performance.now();
    const result = await action();
    log(`${name}: ${((performance.now() - start) / 1000).toFixed(1)} s`);
    return result;
  };
  const config = await readConfig(project);
  const missing = unsupported(config);
  if (missing.length > 0) throw new WinSpaceError("NOT_SUPPORTED", `This version of WinSpace does not support: ${missing.join(", ")}. Remove it from ${CONFIG_FILE} for now.`);
  const lock = await readLock(project);

  const store = new Store(root, http);
  const next: Lock = { tools: {}, powershellModules: {} };
  const tools: ToolSetup[] = [];
  const seven = config.tools.powershell.find((v) => v !== "5.1");
  if (seven !== undefined) {
    const { entry, file } = await step(`Loading PowerShell ${seven}`, () => loadLocked(store, lock.tools.powershell, { version: seven }, () => resolvePowerShell(seven, http, signal), { signal }));
    next.tools.powershell = entry;
    tools.push(powerShellSetup(file));
  }
  const space = await step("Creating the space", () => createSpace(root, { kind: "session", project, tools, env: config.env, signal }));
  try {
    const shells = await shellsOf(space, config.tools.powershell);
    if (config.powershell.module !== undefined || config.powershell.dependencies.length > 0) {
      next.powershellModules = await step("Loading PowerShell modules", () => installModules({ space, config, shells, scripts, http, lock, signal, log }));
    }
    signal.throwIfAborted();
    if ((Object.keys(next.tools).length > 0 || Object.keys(next.powershellModules).length > 0) && (await writeLock(project, next))) log("winspace.lock was updated");
    return { config, space, shells };
  } catch (e) {
    await space.dispose();
    throw e;
  }
}

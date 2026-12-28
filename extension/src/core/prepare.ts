import * as fs from "node:fs/promises";
import * as path from "node:path";
import schema from "../../../schema/winspace.schema.json" with { type: "json" };
import type { Config } from "./config.ts";
import { WinSpaceError } from "./errors.ts";
import type { HttpClient } from "./http.ts";
import { extendLock, extendMatrix, loadLocked, lockFile, lockFor, readLock, replaceLock, type Lock } from "./lock.ts";
import { applyCombination, combinationsOf } from "./matrix.ts";
import { copyModule } from "./moduleCopy.ts";
import { REQUEST_FOLDER } from "./moduleRequests.ts";
import { checkModules, installModules } from "./modules.ts";
import { gitSetup, resolveGit } from "./minGit.ts";
import { nodeSetup, resolveNode } from "./node.ts";
import { powerShellSetup, resolvePowerShell, shellsOf, type ScriptFolder, type Shell } from "./powershell.ts";
import { loadConfig, profileFile } from "./profiles.ts";
import { pythonSetup, resolvePython } from "./python.ts";
import { useProject } from "./projectUse.ts";
import { runSetup } from "./setup.ts";
import { checkRules, type Rules } from "./rules.ts";
import { createSpace, type Space, type ToolSetup } from "./space.ts";
import { CORE_MODULES, checkSystemModules, skipUnlisted } from "./systemModules.ts";
import { Store } from "./store.ts";

export interface PrepareInput {
  project: string;
  /** BASE for winspace.yaml alone. */
  profile: string;
  /** Folder for spaces and archives. */
  root: string;
  scripts: ScriptFolder;
  http: HttpClient;
  /** Reads the rules of the company. They are asked for at every start. */
  readRules: () => Promise<Rules>;
  log: (text: string) => void;
  /** Loads only what the lock file names and does not change it. */
  locked?: boolean;
  /** Combination for a test run, see combinationsOf. Without it, the space is for a session. */
  test?: string;
}

export interface Prepared {
  profile: string;
  config: Config;
  space: Space;
  shells: Shell[];
  /** What was loaded for the configuration. */
  lock: Lock;
  /** Modules that were added in a terminal and that nobody configured. */
  added: Lock["powershellModules"];
}

export async function readConfig(project: string, profile: string): Promise<Config> {
  const { config, problems } = await loadConfig(project, profile);
  if (config) return config;
  const [first] = problems;
  const more = problems.length > 1 ? ` (and ${problems.length - 1} more)` : "";
  throw new WinSpaceError("CONFIG_INVALID", `${profileFile(profile)}, line ${(first?.start.line ?? 0) + 1}: ${first?.message ?? "not valid"}${more}`);
}

/** Loaded only if winspace.yaml lists them (decision 27). */
const OPTIONAL_TOOLS = [
  { id: "node", name: "Node", resolve: resolveNode, setup: nodeSetup },
  { id: "python", name: "Python", resolve: resolvePython, setup: pythonSetup },
  { id: "git", name: "Git", resolve: resolveGit, setup: gitSetup },
] as const;

/** Tools that the schema knows, but that this version cannot carry out. Ignoring them would mislead. */
export function unsupported({ tools }: Config, entries: Record<string, object> = schema.properties.tools.properties): string[] {
  return Object.keys(tools).filter((t) => "x-planned" in (entries[t] ?? {})).map((t) => `tools.${t}`);
}

/** Carries out all steps from winspace.yaml to a usable space. Nothing stays behind after an error. */
export async function prepareSpace({ project, profile, root, scripts, http, readRules, log, locked = false, test }: PrepareInput, { signal, onStep }: { signal: AbortSignal; onStep: (step: string) => void }): Promise<Prepared> {
  const step = async <T>(name: string, action: () => Promise<T>): Promise<T> => {
    signal.throwIfAborted();
    onStep(name);
    const start = performance.now();
    const result = await action();
    log(`${name}: ${((performance.now() - start) / 1000).toFixed(1)} s`);
    return result;
  };
  const [usual, rules] = await Promise.all([readConfig(project, profile), readRules()]);
  checkRules(usual, rules);
  const combinations = combinationsOf(usual);
  const combination = combinations.find((c) => c.id === test);
  const config = combination ? applyCombination(usual, combination) : usual;
  const missing = unsupported(config);
  if (missing.length > 0) throw new WinSpaceError("NOT_SUPPORTED", `This version of WinSpace does not support: ${missing.join(", ")}. Remove it from ${profileFile(profile)} for now.`);
  if (test !== undefined && !combination) throw new WinSpaceError("CONFIG_INVALID", `PowerShell ${test} is not listed in ${profileFile(profile)}.`);
  const stored = await readLock(project, profile);
  const lock = combination && !combination.usual ? lockFor(stored, combination.id) : stored;
  // 5.1 stays in the list for tests in 7: it decides too which modules are loaded, and test
  // spaces should contain the same ones as a session
  const versions = combination?.powershell === "5.1" ? ["5.1"] : config.tools.powershell;

  const listed = config.powershell.systemModules === "all" ? undefined : config.powershell.systemModules;
  const store = new Store(root, http);
  const next: Lock = { tools: {}, powershellModules: {} };
  const tools: ToolSetup[] = [];
  const seven = versions.find((v) => v !== "5.1");
  if (seven !== undefined) {
    const { entry, file } = await step(`Loading PowerShell ${seven}`, () => loadLocked(store, lock.tools.powershell, { version: seven }, () => resolvePowerShell(seven, http, signal), { signal, ...(locked && { locked: { file: lockFile(profile), name: "PowerShell" } }) }));
    next.tools.powershell = entry;
    tools.push(powerShellSetup(file, listed && skipUnlisted(listed, test === undefined)));
  }
  // Test runs with Pester need only PowerShell
  for (const { id, name, resolve, setup } of test === undefined ? OPTIONAL_TOOLS : []) {
    const version = config.tools[id];
    if (version === undefined) continue;
    const { entry, file } = await step(`Loading ${name} ${version}`, () => loadLocked(store, lock.tools[id], { version }, () => resolve(version, http, signal), { signal, ...(locked && { locked: { file: lockFile(profile), name } }) }));
    next.tools[id] = entry;
    tools.push(setup(file, version));
  }
  const space = await step("Creating the space", () => createSpace(root, { kind: test === undefined ? "session" : "test", project, profile, tools, env: config.env, signal, guard: { scripts, log }, ...(listed && { systemModules: listed }) }));
  try {
    let prepared = () => Promise.resolve();
    if (test === undefined) {
      const use = () => useProject(root, space, { project, profile, clean: config.clean, setup: config.setup.length > 0, signal, log });
      prepared = await (config.clean.length > 0 ? step("Cleaning the project", use) : use());
    }
    const shells = await shellsOf(space, versions);
    if (listed) await checkSystemModules(listed, shells, versions.length === config.tools.powershell.length, log);
    if (config.powershell.module !== undefined || config.powershell.dependencies.length > 0) {
      next.powershellModules = await step("Loading PowerShell modules", () => installModules({ space, config, shells, scripts, http, rules, lock, signal, log, ...(locked && { locked: lockFile(profile) }) }));
    }
    if (listed) {
      const names = await fs.readdir(space.systemModules);
      const load = [...names.filter((n) => !CORE_MODULES.includes(n)), ...Object.keys(next.powershellModules)];
      // The script itself loads the other two core modules before anything else
      for (const shell of shells) if (shell.edition === "5.1") shell.load = ["Microsoft.PowerShell.Security", ...load];
    }
    const own: string[] = [];
    const { module } = config.powershell;
    if (test !== undefined && module !== undefined) own.push(path.basename(await step("Copying the module", () => copyModule(space, module, { signal, log }))));
    await checkModules(space, [...Object.keys(next.powershellModules), ...own]);
    if (test === undefined) await fs.mkdir(path.join(space.paths.root, REQUEST_FOLDER));
    if (test === undefined) await runSetup(space, project, config.setup, { signal, log, onStep });
    await prepared();
    signal.throwIfAborted();
    const ids = combinations.filter((c) => !c.usual).map((c) => c.id);
    const write = () => {
      if (!combination) return replaceLock(project, next, profile, ids);
      if (combination.usual) return extendLock(project, next, profile, ids);
      // Named in the file with this version, so terminals will need exactly this
      const isCommon = (name: string) => usual.powershell.dependencies.some((d) => d.name.toLowerCase() === name.toLowerCase() && !(d.name in combination.modules));
      return extendMatrix(project, combination.id, next, profile, ids, isCommon);
    };
    if (!locked && (Object.keys(next.tools).length > 0 || Object.keys(next.powershellModules).length > 0) && (await write())) log(`${lockFile(profile)} was updated`);
    return { profile, config, space, shells: test === undefined ? shells : shells.filter((s) => s.version === combination?.powershell), lock: next, added: {} };
  } catch (e) {
    await space.dispose();
    throw e;
  }
}

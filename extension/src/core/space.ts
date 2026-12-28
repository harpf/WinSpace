import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { deleteSpace, deleteUnfinishedDownloads, emptyTrash, isRunning, isSpaceName, realSubfolder } from "./delete.ts";
import { buildEnvironment, windowsModules, type SpacePaths, type ToolEnvironment } from "./environment.ts";
import { WinSpaceError } from "./errors.ts";
import { Guard } from "./guard.ts";
import { killTree } from "./processes.ts";
import { endUse } from "./projectUse.ts";
import type { RetryOptions } from "./removeTree.ts";
import { linkSystemModules } from "./systemModules.ts";
import { unpack, type UnpackOptions } from "./unpack.ts";

export interface ToolSetup {
  /** Name of the folder in "tools". */
  id: string;
  /** Verified archive. Without it the tool belongs to Windows. */
  archive?: { file: string; options?: Omit<UnpackOptions, "signal"> };
  /** Changes files of the tool right after unpacking. */
  adapt?: (folder: string) => Promise<void>;
  /** Gets the folder of the tool, or undefined without an archive. */
  environment(folder: string | undefined, paths: SpacePaths): ToolEnvironment;
}

export interface SpaceOptions {
  kind: "session" | "test";
  project: string;
  /** Shown in the list of spaces. */
  profile?: string;
  tools: ToolSetup[];
  /** The only modules of Windows that the space offers. Default: all. */
  systemModules?: string[];
  /** "env" from winspace.yaml. */
  env: Record<string, string>;
  host?: NodeJS.ProcessEnv;
  /** Also ends programs that detach themselves. Only on Windows. */
  guard?: { scripts: string; log: (text: string) => void };
  signal?: AbortSignal;
}

/** A folder and the variables that point into it, with a guard that ends its processes. */
export class Space {
  readonly id: string;
  readonly kind: "session" | "test";
  readonly project: string;
  readonly paths: SpacePaths;
  readonly env: Readonly<Record<string, string>>;
  /** Folder with the modules of Windows that the space offers. */
  readonly systemModules: string;
  readonly #root: string;
  readonly #processes = new Set<number>();
  readonly #guard: Guard | undefined;
  #disposing: Promise<boolean> | undefined;

  constructor(root: string, id: string, options: SpaceOptions, paths: SpacePaths, env: Record<string, string>, systemModules: string, guard?: Guard) {
    this.#guard = guard;
    this.#root = root;
    this.id = id;
    this.kind = options.kind;
    this.project = options.project;
    this.paths = paths;
    this.env = Object.freeze(env);
    this.systemModules = systemModules;
  }

  get disposed(): boolean {
    return this.#disposing !== undefined;
  }

  /** Wait for this before starting a process, so that nothing it starts escapes. Never waits long. */
  async guarded(): Promise<void> {
    await this.#guard?.soon();
  }

  /** Processes registered here are ended with the space, including those they started. */
  track(pid: number): void {
    if (this.disposed) throw new Error("The space has already ended.");
    this.#processes.add(pid);
    void this.#guard?.add(pid);
  }

  untrack(pid: number): void {
    this.#processes.delete(pid);
  }

  /**
   * For a process that should end soon. Until it really has ended, it still ends with the
   * space: a VS Code server reports closed terminals whose process it keeps.
   */
  untrackWhenEnded(pid: number, intervalMs = 500): void {
    if (!this.#processes.has(pid)) return;
    if (!isRunning(pid)) return this.untrack(pid);
    setTimeout(() => this.untrackWhenEnded(pid, intervalMs), intervalMs).unref();
  }

  /**
   * Ends all processes and deletes the space. Returns false if files are still in use;
   * cleanLeftovers then deletes the rest later.
   */
  dispose(options?: RetryOptions): Promise<boolean> {
    this.#disposing ??= (async () => {
      await Promise.all([...this.#processes].map((pid) => killTree(pid)));
      this.#processes.clear();
      // Last: if it ended a parent first, children that are not in the job could no longer be found
      await this.#guard?.end();
      await endUse(this.paths.root);
      try {
        return await deleteSpace(this.#root, this.id, options);
      } catch (e) {
        if (e instanceof WinSpaceError && e.code === "SPACE_BUSY") return false;
        throw e;
      }
    })();
    return this.#disposing;
  }
}

/** Creates a new, empty space. If a step fails or is cancelled, nothing stays behind. */
export async function createSpace(root: string, options: SpaceOptions): Promise<Space> {
  const { signal } = options;
  signal?.throwIfAborted();
  await fs.mkdir(path.join(root, "spaces"), { recursive: true });
  const spaces = await realSubfolder(root, "spaces");
  // The process ID shows later whether the owner still runs
  const id = `${process.pid}-${randomBytes(4).toString("hex")}`;
  const folder = path.join(spaces, id);
  await fs.mkdir(folder); // fails if it exists, so a space is never used twice
  let guard: Guard | undefined;
  try {
    const paths: SpacePaths = {
      root: folder,
      tools: path.join(folder, "tools"),
      modules: path.join(folder, "modules"),
      home: path.join(folder, "home"),
      temp: path.join(folder, "temp"),
      cache: path.join(folder, "cache"),
      project: path.join(folder, "project"),
    };
    for (const p of [paths.tools, paths.modules, paths.temp, paths.cache, path.join(paths.home, "AppData", "Roaming"), path.join(paths.home, "AppData", "Local")]) {
      await fs.mkdir(p, { recursive: true });
    }
    const info = { version: 1, owner: process.pid, project: options.project, profile: options.profile ?? "", kind: options.kind, created: new Date().toISOString() };
    await fs.writeFile(path.join(folder, "space.json"), `${JSON.stringify(info, null, 2)}\n`);

    // Starts now, so that it is ready when the tools are
    if (options.guard && process.platform === "win32") guard = new Guard(options.guard.scripts, buildEnvironment({ host: options.host ?? process.env, paths, project: options.project, tools: [], configured: {} }), options.guard.log);
    const tools = await placeTools(options.tools, paths, signal);
    const systemModules = options.systemModules ? path.join(folder, "system") : windowsModules(process.env.SystemRoot);
    if (options.systemModules) await linkSystemModules(systemModules, options.systemModules);
    const env = buildEnvironment({ host: options.host ?? process.env, paths, project: options.project, tools, configured: options.env, ...(options.systemModules && { systemModules }) });
    signal?.throwIfAborted();
    return new Space(root, id, options, paths, env, systemModules, guard);
  } catch (e) {
    await guard?.end();
    await deleteSpace(root, id).catch(() => undefined); // the first error is the interesting one
    throw e;
  }
}

/**
 * Decision 2 of the technical plan: every space unpacks its tools again. If that turns
 * out to be too slow, only this function has to change.
 */
async function placeTools(tools: ToolSetup[], paths: SpacePaths, signal: AbortSignal | undefined): Promise<ToolEnvironment[]> {
  return Promise.all(tools.map(async (tool) => {
    if (!tool.archive) return tool.environment(undefined, paths);
    const folder = path.join(paths.tools, tool.id);
    await unpack(tool.archive.file, folder, { ...tool.archive.options, ...(signal && { signal }) });
    await tool.adapt?.(folder);
    return tool.environment(folder, paths);
  }));
}

/**
 * Removes what stayed behind when a process ended without cleaning up. Windows can give
 * the old process ID to a new program; the space then stays until that one has ended.
 */
export async function cleanLeftovers(root: string, options?: RetryOptions): Promise<{ removed: string[]; left: string[] }> {
  const removed: string[] = [];
  const left: string[] = [];
  const names = await fs.readdir(path.join(root, "spaces")).catch(() => []);
  for (const name of names) {
    if (!isSpaceName(name) || isRunning(Number(name.split("-")[0]))) continue;
    const gone = await deleteSpace(root, name, options).catch((e: unknown) => {
      if (e instanceof WinSpaceError && e.code === "SPACE_BUSY") return false;
      throw e;
    });
    (gone ? removed : left).push(name);
  }
  left.push(...(await emptyTrash(root, options)).left);
  await deleteUnfinishedDownloads(root, options);
  return { removed, left: [...new Set(left)] };
}

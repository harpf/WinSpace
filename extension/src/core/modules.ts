import * as fs from "node:fs/promises";
import * as path from "node:path";
import { GALLERY, type Config } from "./config.ts";
import { WinSpaceError } from "./errors.ts";
import { copyFolderModules, type FolderModule } from "./folderModules.ts";
import { NotFoundError, type HttpClient } from "./http.ts";
import { loadLocked, outdatedLock, type Lock, type LockedDownload, type LockedFolder } from "./lock.ts";
import { parseNuspec, type PackageInfo } from "./nuspec.ts";
import { readManifest, type ScriptFolder, type Shell } from "./powershell.ts";
import { blockedModule, isModuleAllowed, type Rules } from "./rules.ts";
import { repositoriesOf, type Repository } from "./repositories.ts";
import type { Space } from "./space.ts";
import { Store } from "./store.ts";
import { readArchiveText, unpack } from "./unpack.ts";
import { compareVersions, describeRange, satisfies, type VersionRange } from "./versions.ts";

export interface ModuleOptions {
  space: Space;
  config: Config;
  shells: Shell[];
  scripts: ScriptFolder;
  http: HttpClient;
  rules: Rules;
  /** Content of winspace.lock before the start. */
  lock: Lock;
  /** Name of the lock file, if nothing may be loaded that it does not name. */
  locked?: string;
  signal?: AbortSignal;
  log?: (text: string) => void;
  galleryAddress?: string;
}

interface Package {
  entry: LockedDownload | LockedFolder;
  /** Missing for modules from a folder, which are in the space already. */
  file?: string;
  info: PackageInfo;
  /** Name of the repository. Missing for modules from a folder. */
  repository?: string;
}

interface Demand {
  name: string;
  range: VersionRange;
  /** Who needs it, for messages. */
  by: string;
  /** Needed by a module from a folder: the name can be internal and must not be asked for in the Gallery. */
  internal?: boolean;
  /** Where it is looked up if winspace.yaml does not name it: only in the repository of who needs it. */
  repository: string;
}

/**
 * Loads all PowerShell modules of the configuration with everything they need into the
 * space. Returns the entries for winspace.lock.
 */
export async function installModules(options: ModuleOptions): Promise<Lock["powershellModules"]> {
  const { space, config, shells, signal } = options;
  const shell = shells.find((s) => s.edition === "7") ?? shells[0];
  if (!shell) return {};
  const demands: Demand[] = [];
  const module = config.powershell.module;
  if (module !== undefined && /\.psd1$/i.test(module)) {
    const manifest = await readManifest(space, shell, options.scripts, path.join(space.project, module), signal ? { signal } : {});
    demands.push(...manifest.required.map((r) => ({ ...r, by: module, repository: GALLERY })));
  }
  const folders = await copyFolderModules({ ...options, shell, lock: options.lock.powershellModules });
  return place(await new Resolver(options, folders).resolve(demands), options);
}

/** Loads one more module into a space that is in use. "lock" names what is already there; nothing of it changes. */
export async function addModule(options: ModuleOptions, name: string, version: string): Promise<Lock["powershellModules"]> {
  const { config, lock } = options;
  const dependencies = [...config.powershell.dependencies, { name, version, source: { kind: "repository" as const, repository: GALLERY } }];
  // Their needs were met at the start
  const folders = Object.entries(lock.powershellModules).flatMap(([id, entry]) => ("path" in entry ? [{ entry, info: { id, version: entry.version, dependencies: [] } }] : []));
  const packages = await new Resolver({ ...options, config: { ...config, powershell: { ...config.powershell, dependencies } } }, folders).resolve([]);
  const present = new Map(Object.entries(lock.powershellModules).map(([n, e]) => [n.toLowerCase(), e.version]));
  const news = packages.filter(({ info }) => {
    const old = present.get(info.id.toLowerCase());
    if (old !== undefined && compareVersions(old, info.version) !== 0) {
      throw new WinSpaceError("MODULE_CONFLICT", `${name} ${version} needs ${info.id} ${info.version}, but this space already contains ${old}. Add ${name} to winspace.yaml and renew the space.`);
    }
    return old === undefined;
  });
  return place(news, options);
}

/** Stops if the module folder does not contain exactly what the lock file and the project name. */
export async function checkModules(space: Space, expected: string[]): Promise<void> {
  const found = new Map((await fs.readdir(space.paths.modules)).map((n) => [n.toLowerCase(), n]));
  const wanted = new Map(expected.map((n) => [n.toLowerCase(), n]));
  const missing = [...wanted].filter(([key]) => !found.has(key)).map(([, n]) => n);
  const more = [...found].filter(([key]) => !wanted.has(key)).map(([, n]) => n);
  if (missing.length + more.length === 0) return;
  const parts = [missing.length > 0 && `missing: ${missing.join(", ")}`, more.length > 0 && `not expected: ${more.join(", ")}`].filter(Boolean).join("; ");
  throw new WinSpaceError("MODULES_DIFFER", `The modules in the space differ from the lock file (${parts}). Another program may have changed the space, for example a virus scanner. Try again.`);
}

async function place(packages: Package[], { space, signal, log }: ModuleOptions): Promise<Lock["powershellModules"]> {
  const entries: Lock["powershellModules"] = {};
  for (const { info, file, entry } of packages) {
    signal?.throwIfAborted();
    entries[info.id] = entry;
    if (file === undefined) continue;
    const folder = path.join(space.paths.modules, info.id);
    await unpack(file, folder, {
      decodeNames: true,
      skip: (name) => /^(_rels|package)\//.test(name) || name === "[Content_Types].xml" || /^[^/]*\.nuspec$/.test(name),
      ...(signal && { signal }),
    });
    const files = (await fs.readdir(folder)).map((f) => f.toLowerCase());
    if (![".psd1", ".psm1", ".dll"].some((e) => files.includes(info.id.toLowerCase() + e))) {
      throw new WinSpaceError("MODULE_INVALID", `${info.id} ${info.version} is not a PowerShell module.`);
    }
    log?.(`Module ${info.id} ${info.version}`);
  }
  return entries;
}

/**
 * Decides on one version per module. Entries of winspace.yaml are fixed. For all others
 * the lowest version that fits everybody is taken, so that the result is always the same.
 */
class Resolver {
  readonly #options: ModuleOptions;
  /** Belongs to the space, because packages must be loaded again every time. */
  readonly #store: Store;
  readonly #repositories: Map<string, Repository>;
  readonly #loaded = new Map<string, Promise<Package>>();
  readonly #fixed: Map<string, { name: string; version: string; repository: string }>;
  readonly #folders: Map<string, FolderModule>;
  readonly #system: string[][];
  /** With a list of system modules, nothing is added without being named. */
  readonly #listed: Set<string> | undefined;

  constructor(options: ModuleOptions, folders: FolderModule[]) {
    this.#options = options;
    this.#folders = new Map(folders.map((f) => [f.info.id.toLowerCase(), f]));
    this.#store = new Store(options.space.paths.cache, options.http);
    this.#repositories = repositoriesOf(options.config, { http: options.http, project: options.space.project, ...(options.galleryAddress !== undefined && { galleryAddress: options.galleryAddress }) });
    this.#fixed = new Map(options.config.powershell.dependencies.map((d) =>
      [d.name.toLowerCase(), { name: d.name, version: d.version, repository: d.source.kind === "repository" ? d.source.repository : "" }]));
    this.#system = options.shells.map((s) => s.systemModules);
    const { systemModules } = options.config.powershell;
    this.#listed = systemModules === "all" ? undefined : new Set(systemModules.map((n) => n.toLowerCase()));
  }

  async resolve(first: Demand[]): Promise<Package[]> {
    /** Versions that turned out to be necessary in an earlier round. */
    const raised = new Map<string, string>();
    for (;;) {
      const chosen = new Map<string, Package>();
      const demanded = new Map<string, Demand[]>();
      const conflict = await this.#round(first, raised, chosen, demanded);
      if (!conflict) return [...chosen.values()].sort((a, b) => a.info.id.localeCompare(b.info.id, "en"));
      const key = conflict.name.toLowerCase();
      const version = lowest(demanded.get(key) ?? []);
      // Each round raises a version, so this ends
      const before = raised.get(key);
      if (version === undefined || (before !== undefined && compareVersions(version, before) <= 0)) throw this.#impossible(conflict.name, demanded.get(key) ?? []);
      raised.set(key, version);
    }
  }

  /** Follows all dependencies once. Returns a demand that does not fit the chosen version. */
  async #round(first: Demand[], raised: Map<string, string>, chosen: Map<string, Package>, demanded: Map<string, Demand[]>): Promise<Demand | undefined> {
    const fixed = [...this.#fixed.values()].map((f): Demand => ({ name: f.name, range: { min: f.version, max: f.version }, by: "winspace.yaml", repository: f.repository }));
    let level = [...fixed, ...first];
    while (level.length > 0) {
      const news: Demand[] = [];
      for (const demand of level) {
        const key = demand.name.toLowerCase();
        if (demand.internal && !this.#fixed.has(key) && !(await this.#isSystemModule(demand.name))) throw unnamed(demand);
        const all = demanded.get(key);
        if (all) {
          // Which one is meant? A public package must not replace an internal one, see 14a
          if (!this.#fixed.has(key) && all[0] && all[0].repository !== demand.repository) throw ambiguous(all[0], demand);
          all.push(demand);
        }
        else if (this.#fixed.has(key) || !(await this.#isSystemModule(demand.name))) {
          if (!this.#fixed.has(key) && this.#listed) throw notListed(demand);
          demanded.set(key, [demand]);
          news.push(demand);
        }
      }
      const blocked = news.find((d) => !isModuleAllowed(d.name, this.#options.rules));
      if (blocked) throw blockedModule(blocked.name, this.#options.rules, blocked.by);
      const loaded = await Promise.all(news.map((d) => {
        const key = d.name.toLowerCase();
        return this.#load(d, demanded.get(key) ?? [], this.#fixed.get(key)?.version ?? raised.get(key));
      }));
      news.forEach((d, i) => chosen.set(d.name.toLowerCase(), loaded[i] as Package));
      for (const [key, demands] of demanded) {
        const version = chosen.get(key)?.info.version;
        const wrong = version === undefined ? undefined : demands.find((d) => !satisfies(version, d.range));
        if (!wrong) continue;
        if (!this.#fixed.has(key)) return wrong;
        throw new WinSpaceError("MODULE_CONFLICT", `${wrong.by} needs ${wrong.name} in ${describeRange(wrong.range)}, but winspace.yaml names ${version}. Change the version there.`);
      }
      level = loaded.flatMap((p) => p.info.dependencies.map((d): Demand => ({ ...d, by: `${p.info.id} ${p.info.version}`, internal: p.file === undefined, repository: p.repository ?? GALLERY })));
    }
    return undefined;
  }

  #impossible(name: string, demands: Demand[]): WinSpaceError {
    const list = demands.map((d) => `${d.by} needs ${describeRange(d.range)}`).join(", ");
    return new WinSpaceError("MODULE_CONFLICT", `No version of ${name} fits everybody: ${list}. Name a version under "powershell.dependencies".`);
  }

  /** True if every PowerShell of the space brings the module along. */
  async #isSystemModule(name: string): Promise<boolean> {
    if (/[\\/:*?"<>|]/.test(name)) return false;
    // If only one PowerShell has it, the log says so already
    if (this.#listed?.has(name.toLowerCase())) return true;
    const has = async (folders: string[]) => (await Promise.all(folders.map((f) => fs.stat(path.join(f, name)).then((s) => s.isDirectory(), () => false)))).includes(true);
    return (await Promise.all(this.#system.map(has))).every(Boolean);
  }

  async #load(demand: Demand, demands: Demand[], version: string | undefined): Promise<Package> {
    const folder = this.#folders.get(demand.name.toLowerCase());
    if (folder) return folder;
    // Free of choice, the version in the lock file stays as long as it fits
    const repository = this.#repositories.get(demand.repository);
    if (!repository) throw new Error(`The repository ${demand.repository} is missing.`);
    const old = this.#locked(demand.name, repository.address);
    const choice = version ?? (old && demands.every((d) => satisfies(old.version, d.range)) ? old.version : lowest(demands));
    if (choice === undefined && demands.some((d) => d.range.min !== undefined || d.range.max !== undefined)) throw this.#impossible(demand.name, demands);
    const key = `${demand.name.toLowerCase()} ${choice ?? ""}`;
    let loading = this.#loaded.get(key);
    if (!loading) this.#loaded.set(key, (loading = this.#download(demand, repository, choice, old)));
    return loading;
  }

  #locked(name: string, address: string): LockedDownload | undefined {
    const entry = Object.entries(this.#options.lock.powershellModules).find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1];
    return entry && "url" in entry && entry.repository === address ? entry : undefined;
  }

  async #download(demand: Demand, repository: Repository, version: string | undefined, old: LockedDownload | undefined): Promise<Package> {
    const { signal, locked } = this.#options;
    const fits = old !== undefined && old.version === version;
    if (locked !== undefined && !fits) {
      const any = Object.entries(this.#options.lock.powershellModules).find(([n]) => n.toLowerCase() === demand.name.toLowerCase())?.[1];
      throw outdatedLock(locked, `${demand.name}${version === undefined ? "" : ` ${version}`} from ${repository.address} for ${demand.by}`, any);
    }
    const missing = (cause?: unknown) => {
      const text = `${demand.name}${version === undefined ? "" : ` ${version}`} does not exist in ${repository.title}. It is needed by ${demand.by}.`;
      const named = this.#fixed.has(demand.name.toLowerCase()) || repository.name === GALLERY;
      return named ? new WinSpaceError("VERSION_NOT_FOUND", text, { cause })
        : new WinSpaceError("MODULE_NOT_LISTED", `${text} WinSpace does not look for it elsewhere. Add ${demand.name} with its source under "powershell.dependencies".`, { cause });
    };
    let result: Awaited<ReturnType<typeof loadLocked>>;
    try {
      result = await loadLocked(this.#store, fits && repository.owns(old.url) ? old : undefined, { version: version ?? "latest", repository: repository.address }, async () => {
        const place = await repository.find(demand.name, version, signal);
        if (!place) throw missing();
        // The checksum counts even if the package has moved
        return { url: place.url, ...(fits && { sha256: old.sha256 }) };
      }, { fileOf: (url) => repository.fileOf(url), open: (url, s) => repository.open(url, s), ...(signal && { signal }) });
    } catch (e) {
      throw e instanceof NotFoundError ? missing(e) : e;
    }
    const nuspec = await readArchiveText(result.file, (name) => /^[^/]+\.nuspec$/i.test(name));
    const info = nuspec === undefined ? undefined : parseNuspec(nuspec);
    if (!info) throw new WinSpaceError("MODULE_INVALID", `${result.entry.url} has no valid description.`);
    if (info.id.toLowerCase() !== demand.name.toLowerCase() || !/^[\w.-]+$/.test(info.id) || (version !== undefined && compareVersions(info.version, version) !== 0)) {
      throw new WinSpaceError("MODULE_INVALID", `${result.entry.url} contains ${info.id} ${info.version} instead of ${demand.name}${version === undefined ? "" : ` ${version}`}.`);
    }
    // The newest version is only known now; the lock file needs a lasting address
    const lasting = version === undefined && repository.name === GALLERY ? (await repository.find(demand.name, info.version))?.url : undefined;
    const entry = { ...result.entry, ...(version === undefined && { version: info.version }), ...(lasting !== undefined && { url: lasting }) };
    return { entry, file: result.file, info, repository: repository.name };
  }
}

function unnamed({ name, range, by }: Demand): WinSpaceError {
  return new WinSpaceError("MODULE_NOT_LISTED", `${by} comes from a folder and needs ${name} (${describeRange(range)}). WinSpace does not look for it by itself, because the name could be internal. Add ${name} with its version under "powershell.dependencies", with "path" if it does not come from the PowerShell Gallery.`);
}

function ambiguous(a: Demand, b: Demand): WinSpaceError {
  return new WinSpaceError("MODULE_NOT_LISTED", `${a.by} from ${a.repository} and ${b.by} from ${b.repository} both need ${a.name}. Add ${a.name} with its source under "powershell.dependencies", so that it is clear which one is meant.`);
}

function notListed({ name, range, by }: Demand): WinSpaceError {
  return new WinSpaceError("MODULE_NOT_LISTED", `${by} needs ${name} (${describeRange(range)}). With a list under "powershell.systemModules", every module must be named: add ${name} there if it belongs to Windows or PowerShell, otherwise with its version under "powershell.dependencies".`);
}

/** Lowest version that all demands allow, if it can be read from them. */
function lowest(demands: Demand[]): string | undefined {
  const candidates = demands.flatMap((d) => (d.range.min !== undefined && !d.range.minExclusive ? [d.range.min] : []));
  if (candidates.length === 0) candidates.push(...demands.flatMap((d) => (d.range.max !== undefined && !d.range.maxExclusive ? [d.range.max] : [])));
  return candidates.filter((c) => demands.every((d) => satisfies(c, d.range))).sort(compareVersions)[0];
}

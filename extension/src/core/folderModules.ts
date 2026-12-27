import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { Config } from "./config.ts";
import { WinSpaceError } from "./errors.ts";
import { decodeManifest } from "./generator.ts";
import { copyFolder } from "./moduleCopy.ts";
import { outdatedLock, type LockedDownload, type LockedFolder } from "./lock.ts";
import type { PackageInfo } from "./nuspec.ts";
import { readManifest, type ScriptFolder, type Shell } from "./powershell.ts";
import { errorCode } from "./removeTree.ts";
import { shareHint } from "./shares.ts";
import { hashFile } from "./store.ts";
import type { Space } from "./space.ts";
import { compareVersions } from "./versions.ts";

/** Modules from a folder: "path" of a dependency. The folder is only read. */

export interface FolderModule {
  info: PackageInfo;
  entry: LockedFolder;
}

function isInside(project: string, folder: string): boolean {
  const relative = path.relative(project, folder);
  return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..";
}

const isManifest = (name: string) => /\.psd1$/i.test(name);

async function list(folder: string): Promise<string[]> {
  try {
    return await fs.readdir(folder);
  } catch (e) {
    const code = errorCode(e);
    const reason = code === "ENOENT" ? "does not exist" : code === "ENOTDIR" ? "is not a folder" : `cannot be read (${code ?? String(e)})`;
    const hint = /^[a-z]:/i.test(folder) && code === "ENOENT" ? " If the drive is a connected share, use its address, for example \\\\server\\share, because the letter does not exist in every session." : shareHint(folder, e);
    throw new WinSpaceError("MODULE_INVALID", `The folder ${folder} ${reason}.${hint}`, { cause: e });
  }
}

/** Finds <name>.psd1 in the folder itself or in a subfolder named after the version. */
async function findFolder(folder: string, name: string, version: string): Promise<{ folder: string; manifest: string }> {
  const wanted = `${name}.psd1`.toLowerCase();
  const names = await list(folder);
  const direct = names.find((n) => n.toLowerCase() === wanted);
  if (direct !== undefined) return { folder, manifest: direct };
  // PowerShell leaves the suffix out of the names of folders
  for (const sub of [version, version.replace(/-.*$/, "")]) {
    if (!names.includes(sub)) continue;
    const manifest = (await list(path.join(folder, sub))).find((n) => n.toLowerCase() === wanted);
    if (manifest !== undefined) return { folder: path.join(folder, sub), manifest };
  }
  throw new WinSpaceError("MODULE_INVALID", `${folder} contains neither ${name}.psd1 nor a folder ${version} with it.`);
}

/** Copies all modules with a "path" into the space and reads there what they need. */
export async function copyFolderModules({ space, config, shell, scripts, lock, locked, signal, log }: {
  space: Space; config: Config; shell: Shell; scripts: ScriptFolder; lock: Record<string, LockedDownload | LockedFolder>; locked?: string; signal?: AbortSignal; log?: (text: string) => void;
}): Promise<FolderModule[]> {
  const result: FolderModule[] = [];
  for (const { name, version, source } of config.powershell.dependencies) {
    if (source.kind !== "path") continue;
    signal?.throwIfAborted();
    const { folder, manifest } = await findFolder(path.resolve(space.project, source.path), name, version);
    const id = manifest.replace(/\.psd1$/i, "");
    const target = path.join(space.paths.modules, id);
    await copyFolder(folder, target, { ...(signal && { signal }), ...(log && { log }) });
    const read = await readManifest(space, shell, scripts, path.join(target, manifest), signal ? { signal } : {});
    if (compareVersions(read.version, version) !== 0) {
      throw new WinSpaceError("MODULE_VERSION_MISMATCH", `${path.join(folder, manifest)} has version ${read.version}, but winspace.yaml names ${version}. Correct the version there or in the manifest.`);
    }
    const sha256 = await hashFolder(target);
    const old = Object.entries(lock).find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1];
    const fits = old !== undefined && "path" in old && old.path === source.path && old.version === version;
    if (locked !== undefined && !fits) throw outdatedLock(locked, `${id} ${version} from ${source.path}`, old);
    if (fits && old.sha256 !== sha256) {
      // Inside the project, Git decides on the content. It also changes line endings, and so the checksum
      if (locked !== undefined && !isInside(space.project, folder)) {
        throw new WinSpaceError("LOCK_OUTDATED", `The content of ${id} in ${folder} is not the one in ${locked}, but its version is still ${version}. Raise the version of the module, or start once without --locked and commit ${locked}.`);
      }
      log?.(`Warning: the content of ${id} in ${folder} has changed since the last start, but its version is still ${version}`);
    }
    log?.(`Module ${id} ${version} from ${folder}`);
    result.push({ info: { id, version, dependencies: read.required }, entry: { version, path: source.path, sha256 } });
  }
  return result;
}

/** One checksum for names and content of all files. */
export async function hashFolder(folder: string): Promise<string> {
  // Not with "recursive": the Node of VS Code 1.90 does not name the folder of an entry, see P33
  const files: string[] = [];
  const collect = async (inner: string): Promise<void> => {
    for (const e of await fs.readdir(path.join(folder, inner), { withFileTypes: true })) {
      if (e.isDirectory()) await collect(`${inner}${e.name}/`);
      else if (e.isFile()) files.push(inner + e.name);
    }
  };
  await collect("");
  files.sort();
  const hash = createHash("sha256");
  for (const file of files) hash.update(`${file}\0${await hashFile(path.join(folder, file))}\n`);
  return hash.digest("hex");
}

export interface FolderProposal {
  name: string;
  version: string;
  /** As it should stand in winspace.yaml. */
  path: string;
}

/** Reads name and version for a new entry. "name" is known if the entry exists already. */
export async function proposeFolderModule(project: string, folder: string, name?: string): Promise<FolderProposal> {
  const absolute = path.resolve(project, folder);
  const read = async (from: string): Promise<{ name: string; version: string }[]> => {
    const found: { name: string; version: string }[] = [];
    for (const file of (await list(from)).filter(isManifest)) {
      const id = file.replace(/\.psd1$/i, "");
      if (name !== undefined && id.toLowerCase() !== name.toLowerCase()) continue;
      const text = decodeManifest(await fs.readFile(path.join(from, file)));
      const value = (key: string) => new RegExp(`^\\s*['"]?${key}['"]?\\s*=\\s*['"]([^'"]*)['"]`, "im").exec(text)?.[1]?.trim();
      const [version, suffix] = [value("ModuleVersion"), value("Prerelease")?.replace(/^-/, "")];
      if (version !== undefined) found.push({ name: id, version: suffix ? `${version}-${suffix}` : version });
    }
    return found;
  };
  let found = await read(absolute);
  if (found.length === 0) {
    const versions = (await list(absolute)).filter((n) => /^\d+(\.\d+){1,3}$/.test(n)).sort(compareVersions);
    for (const v of versions.reverse()) if ((found = await read(path.join(absolute, v))).length > 0) break;
  }
  const module = found.find((f) => f.name.toLowerCase() === path.basename(absolute).toLowerCase()) ?? (found.length === 1 ? found[0] : undefined);
  if (!module) throw new WinSpaceError("MODULE_INVALID", found.length === 0 ? `No module manifest (.psd1) with a readable ModuleVersion was found in ${absolute}.` : `${absolute} contains several modules: ${found.map((f) => f.name).join(", ")}. Choose the folder of one module.`);
  const relative = path.relative(project, absolute);
  // Other drives and shares have no relative path
  return { ...module, path: path.isAbsolute(relative) ? absolute : relative === "" ? "." : relative.replaceAll(path.sep, "/") };
}

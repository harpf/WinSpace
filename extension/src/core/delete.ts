import * as fs from "node:fs/promises";
import * as path from "node:path";
import { WinSpaceError } from "./errors.ts";
import type { GitInfo } from "./git.ts";
import { parseCleanPath } from "./projectPath.ts";
import { errorCode, kindOf, removeTree, whileBusy, type RetryOptions } from "./removeTree.ts";

/**
 * Every deletion of WinSpace goes through this file. The rules are in section 11 of
 * docs/technical-plan.md.
 */

/** Process ID of the owner and a random part. */
const SPACE_NAME = /^\d+-[0-9a-f]{8}$/;
const TRASH_NAME = /^\d+-[0-9a-f]{8}(\.\d+)?$/;
/** A finished archive, or an unfinished download with the process ID of its owner. */
const ARCHIVE_NAME = /^([0-9a-f]{64}\.zip|\d+-[0-9a-f]{8}\.part)$/;
const DRAFT = /^(winspace(\.[A-Za-z0-9_-]+)?\.lock|projects\.json)\.[0-9a-f]{8}\.tmp$/;

export function isSpaceName(name: string): boolean {
  return SPACE_NAME.test(name);
}

/**
 * Deletes a space: moves it to "trash" first, so that it is gone at once, then removes
 * it. Returns false if files are still in use. The rest is then deleted by emptyTrash.
 */
export async function deleteSpace(root: string, name: string, options: RetryOptions = {}): Promise<boolean> {
  if (!isSpaceName(name)) throw new WinSpaceError("DELETE_REFUSED", `"${name}" is not the name of a space.`);
  const space = path.join(await realSubfolder(root, "spaces"), name);
  if ((await kindOf(space)) === "missing") return true;
  await fs.mkdir(path.join(root, "trash"), { recursive: true });
  const trash = await realSubfolder(root, "trash");

  let target = path.join(trash, name);
  for (let i = 1; (await kindOf(target)) !== "missing"; i++) target = path.join(trash, `${name}.${i}`);
  try {
    await whileBusy(() => fs.rename(space, target), options);
  } catch (e) {
    if (errorCode(e) === "ENOENT") return true;
    throw new WinSpaceError("SPACE_BUSY", `The space "${name}" is still in use: ${message(e)}`, { cause: e });
  }
  return removed(target, options);
}

/** Finishes deletions that were interrupted. Entries with other names stay untouched. */
export async function emptyTrash(root: string, options: RetryOptions = {}): Promise<{ left: string[] }> {
  if ((await kindOf(path.join(root, "trash"))) === "missing") return { left: [] };
  const trash = await realSubfolder(root, "trash");
  const left: string[] = [];
  for (const name of await fs.readdir(trash)) {
    if (TRASH_NAME.test(name) && !(await removed(path.join(trash, name), options))) left.push(name);
  }
  return { left };
}

/**
 * Removes the folders listed under "clean". All entries are checked before the first one
 * is deleted. Returns the entries that existed.
 */
export async function cleanFolders(project: string, entries: string[], git: GitInfo | undefined, options: RetryOptions = {}): Promise<string[]> {
  if (entries.length === 0) return [];
  const refuse = (entry: string, reason: string, cause?: unknown): never => {
    throw new WinSpaceError("CLEAN_REFUSED", `"${entry}" was not cleaned: ${reason}. Nothing was deleted.`, { cause });
  };
  const base = await fs.realpath(project);
  const targets: { entry: string; file: string }[] = [];
  for (const entry of entries) {
    const parsed = parseCleanPath(entry);
    if ("reason" in parsed) return refuse(entry, `it ${parsed.reason}`);

    let file = base;
    let kind: Awaited<ReturnType<typeof kindOf>> = "folder";
    for (const [i, segment] of parsed.segments.entries()) {
      file = path.join(file, segment);
      kind = await kindOf(file);
      if (kind === "missing") break;
      if (kind !== "folder" && i < parsed.segments.length - 1) return refuse(entry, `"${parsed.segments.slice(0, i + 1).join("/")}" is a ${kind}, not a folder`);
    }
    if (kind === "missing") continue;
    if (kind === "file") return refuse(entry, "it is a file, not a folder");

    if (!git) return refuse(entry, "Git was not found, so it is unknown whether the folder belongs to the project. Install Git or list it under \"tools\"");
    const relative = parsed.segments.join("/");
    try {
      if (await git.hasTrackedFiles(relative)) return refuse(entry, "it contains files that are tracked by Git");
      if (!(await git.isIgnored(relative))) return refuse(entry, "Git does not ignore it. Add it to .gitignore first");
    } catch (e) {
      if (e instanceof WinSpaceError) throw e;
      return refuse(entry, `Git gave no answer (${message(e)})`, e);
    }
    targets.push({ entry, file });
  }
  for (const { entry, file } of targets) {
    try {
      await removeTree(file, options);
    } catch (e) {
      options.signal?.throwIfAborted();
      throw new WinSpaceError("SPACE_BUSY", `"${entry}" could not be removed completely, a file is still in use: ${message(e)}`, { cause: e });
    }
  }
  return targets.map((t) => t.entry);
}

/** Deletes one file from "archives". */
export async function deleteArchive(root: string, name: string, options: RetryOptions = {}): Promise<void> {
  if (!ARCHIVE_NAME.test(name)) throw new WinSpaceError("DELETE_REFUSED", `"${name}" is not the name of an archive.`);
  await removeTree(path.join(await realSubfolder(root, "archives"), name), options);
}

/** Deletes downloads that were interrupted because their process ended. */
export async function deleteUnfinishedDownloads(root: string, options: RetryOptions = {}): Promise<void> {
  if ((await kindOf(path.join(root, "archives"))) === "missing") return;
  for (const name of await fs.readdir(await realSubfolder(root, "archives"))) {
    const owner = /^(\d+)-[0-9a-f]{8}\.part$/.exec(name)?.[1];
    if (owner !== undefined && !isRunning(Number(owner))) await deleteArchive(root, name, options);
  }
}

/** Deletes all finished archives. Those that another window reads right now stay. */
export async function deleteAllArchives(root: string): Promise<{ deleted: number; left: number }> {
  let [deleted, left] = [0, 0];
  if ((await kindOf(path.join(root, "archives"))) === "missing") return { deleted, left };
  for (const name of await fs.readdir(await realSubfolder(root, "archives"))) {
    if (!name.endsWith(".zip") || !ARCHIVE_NAME.test(name)) continue;
    await deleteArchive(root, name, { retries: 0 }).then(() => deleted++, () => left++);
  }
  return { deleted, left };
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: the process exists, but belongs to another user
    return errorCode(e) !== "ESRCH";
  }
}

/** Deletes the temporary file that is written before it replaces a lock file or the list of projects. */
export async function deleteDraft(folder: string, name: string): Promise<void> {
  if (!DRAFT.test(name)) throw new WinSpaceError("DELETE_REFUSED", `"${name}" is not a draft of WinSpace.`);
  await removeTree(path.join(folder, name));
}

/** "spaces", "trash" and "archives" must be real folders: a link would lead the deletion elsewhere. */
export async function realSubfolder(root: string, name: "spaces" | "trash" | "archives"): Promise<string> {
  const folder = path.join(await fs.realpath(root), name);
  const kind = await kindOf(folder);
  if (kind === "link" || kind === "file") throw new WinSpaceError("DELETE_REFUSED", `"${folder}" is a ${kind}, not a folder. Nothing was deleted.`);
  return folder;
}

async function removed(target: string, options: RetryOptions): Promise<boolean> {
  try {
    await removeTree(target, options);
    return true;
  } catch {
    return false;
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

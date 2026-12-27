import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isRunning, isSpaceName, realSubfolder } from "./delete.ts";
import { readLock } from "./lock.ts";
import { listProfiles, listProjects } from "./profiles.ts";
import { kindOf } from "./removeTree.ts";

export interface SpaceInfo {
  id: string;
  /** "own": this window. "left": its window has ended, so it can be deleted. */
  owner: "own" | "other" | "left";
  kind: "session" | "test";
  /** Started by "winspace start" for several calls, see kept.ts. */
  kept: boolean;
  project: string;
  profile: string;
  created: Date | undefined;
  size: number;
}

export interface ArchiveInfo {
  /** Name of the file. */
  id: string;
  /** For example "powershell 7.6.11", if a known project uses it. */
  title: string | undefined;
  size: number;
}

export interface Inventory {
  spaces: SpaceInfo[];
  archives: ArchiveInfo[];
  /** Bytes of deleted spaces whose files were still in use. */
  trash: number;
}

/** Everything that WinSpace keeps on this computer, from all windows. Changes nothing. */
export async function takeInventory(root: string): Promise<Inventory> {
  const names = async (folder: "spaces" | "archives" | "trash") => ((await kindOf(path.join(root, folder))) === "missing" ? [] : fs.readdir(await realSubfolder(root, folder)));
  const titles = await archiveTitles(root);
  const spaces = await Promise.all((await names("spaces")).filter(isSpaceName).map((id) => readSpace(root, id)));
  const archives = await Promise.all((await names("archives")).filter((n) => /^[0-9a-f]{64}\.zip$/.test(n)).map(async (id) => ({
    id, title: titles.get(id.slice(0, -4)), size: await fs.stat(path.join(root, "archives", id)).then((s) => s.size, () => 0),
  })));
  return {
    spaces: spaces.sort((a, b) => Number(b.created ?? 0) - Number(a.created ?? 0)),
    archives: archives.sort((a, b) => Number(a.title === undefined) - Number(b.title === undefined) || (a.title ?? a.id).localeCompare(b.title ?? b.id)),
    trash: (await names("trash")).length > 0 ? await folderSize(path.join(root, "trash")) : 0,
  };
}

async function readSpace(root: string, id: string): Promise<SpaceInfo> {
  const folder = path.join(root, "spaces", id);
  const pid = Number(id.split("-")[0]);
  // The file is missing for a moment while a space is being created
  const raw = await fs.readFile(path.join(folder, "space.json"), "utf8").then((t) => JSON.parse(t) as Record<string, unknown>).catch((): Record<string, unknown> => ({}));
  const text = (name: string) => (typeof raw[name] === "string" ? raw[name] : "");
  const created = new Date(text("created"));
  return {
    id, kind: raw.kind === "test" ? "test" : "session", project: text("project"), profile: text("profile"),
    owner: pid === process.pid ? "own" : isRunning(pid) ? "other" : "left",
    created: Number.isNaN(created.getTime()) ? undefined : created,
    kept: (await kindOf(path.join(folder, "kept.json"))) === "file",
    size: await folderSize(folder),
  };
}

/** Size of all files. Links are not followed; files that vanish meanwhile do not count. */
export async function folderSize(folder: string): Promise<number> {
  let size = 0;
  for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) size += await folderSize(file);
    else if (entry.isFile()) size += await fs.stat(file).then((s) => s.size, () => 0);
  }
  return size;
}

/** Archives are named after their checksum. The lock files of known projects tell what they are. */
async function archiveTitles(root: string): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  for (const { path: project } of await listProjects(root)) {
    for (const profile of await listProfiles(project)) {
      const lock = await readLock(project, profile).catch(() => undefined);
      for (const [name, entry] of [lock, ...Object.values(lock?.testMatrix ?? {})].flatMap((l) => Object.entries(l?.tools ?? {}))) titles.set(entry.sha256, `${name} ${entry.version}`);
    }
  }
  return titles;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  const mb = bytes / 1024 / 1024;
  return mb < 1024 ? `${mb.toFixed(mb < 10 ? 1 : 0)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}

// Ending a space of another window. Its processes belong to that window, so it is only
// asked: a file in the space tells it. The window ends its terminals and deletes the space.

const REQUEST = "end-request";

/** Resolves with false if the other window does not react in time. */
export async function requestEnd(root: string, id: string, timeoutMs = 20_000): Promise<boolean> {
  if (!isSpaceName(id)) throw new Error(`"${id}" is not the name of a space.`);
  const folder = path.join(await realSubfolder(root, "spaces"), id);
  if ((await kindOf(folder)) === "missing") return true;
  await fs.writeFile(path.join(folder, REQUEST), "");
  for (const end = Date.now() + timeoutMs; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) {
    if ((await kindOf(folder)) === "missing") return true;
  }
  return false;
}

/** Calls onRequest once when another window asks to end the space. Returns a function that stops waiting. */
export function onEndRequest(spaceFolder: string, onRequest: () => void, intervalMs = 2000): () => void {
  // No fs.watch: it keeps the folder open, so that Windows could not move it to "trash"
  const timer = setInterval(() => void kindOf(path.join(spaceFolder, REQUEST)).then((kind) => {
    if (kind !== "file" || stopped) return;
    stop();
    onRequest();
  }, () => undefined), intervalMs);
  timer.unref();
  let stopped = false;
  const stop = () => {
    stopped = true;
    clearInterval(timer);
  };
  return stop;
}

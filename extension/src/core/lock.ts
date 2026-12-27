import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { deleteDraft } from "./delete.ts";
import { WinSpaceError } from "./errors.ts";
import { errorCode, whileBusy } from "./removeTree.ts";
import { isSha256, type Artifact, type DownloadOptions, type Store } from "./store.ts";

export const LOCK_FILE = "winspace.lock";
/** Each profile has its own file, because WinSpace removes entries that are not used. */
export const lockFile = (profile = "") => (profile === "" ? LOCK_FILE : `winspace.${profile}.lock`);

/** Something that was downloaded. */
export interface LockedDownload {
  version: string;
  /** Address of the repository, for PowerShell modules only. */
  repository?: string;
  url: string;
  sha256: string;
}

/** A PowerShell module from a folder. Its checksum is only used for a warning. */
export interface LockedFolder {
  version: string;
  path: string;
  sha256: string;
}

export interface LockEntries {
  tools: Record<string, LockedDownload>;
  powershellModules: Record<string, LockedDownload | LockedFolder>;
}

export interface Lock extends LockEntries {
  /** For combinations of "testMatrix": only what differs from the entries above. */
  testMatrix?: Record<string, LockEntries>;
}

export const emptyLock = (): Lock => ({ tools: {}, powershellModules: {} });

export function parseLock(text: string, name = LOCK_FILE): Lock {
  const fail = (reason: string): never => {
    throw new WinSpaceError("LOCK_INVALID", `${name} cannot be read: ${reason}. Restore it from Git. If you delete it, WinSpace creates it again and trusts what it downloads then.`);
  };
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    return fail((e as Error).message);
  }
  const object = (value: unknown, name: string): Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : fail(`"${name}" is not a group of entries`);
  const top = object(raw, name);
  if (top.version !== 1) return fail(`the format version ${JSON.stringify(top.version)} is unknown, a newer WinSpace may have written it`);

  const entry = (value: unknown, name: string): LockedDownload | LockedFolder => {
    const e = object(value, name);
    const text = (key: string) => (typeof e[key] === "string" && e[key] !== "" ? e[key] : fail(`"${name}" has no "${key}"`));
    const sha256 = text("sha256");
    if (!isSha256(sha256)) return fail(`the checksum of "${name}" is not valid`);
    if (e.path !== undefined) return { version: text("version"), path: text("path"), sha256 };
    return { version: text("version"), ...(e.repository !== undefined && { repository: text("repository") }), url: text("url"), sha256 };
  };
  const entries = (from: Record<string, unknown>): LockEntries => {
    const result: LockEntries = { tools: {}, powershellModules: {} };
    for (const [name, value] of Object.entries(object(from.tools ?? {}, "tools"))) {
      const e = entry(value, name);
      result.tools[name] = "url" in e ? e : fail(`the tool "${name}" has no "url"`);
    }
    for (const [name, value] of Object.entries(object(from.powershellModules ?? {}, "powershellModules"))) result.powershellModules[name] = entry(value, name);
    return result;
  };
  const lock: Lock = entries(top);
  if (top.testMatrix !== undefined) lock.testMatrix = Object.fromEntries(Object.entries(object(top.testMatrix, "testMatrix")).map(([id, value]) => [id, entries(object(value, id))]));
  return lock;
}

/** Sorted, so that changes stay readable in Git. */
export function formatLock(lock: Lock): string {
  const sorted = <T>(group: Record<string, T>) => Object.fromEntries(Object.entries(group).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const entries = (e: LockEntries) => ({ tools: sorted(e.tools), powershellModules: sorted(e.powershellModules) });
  const matrix = Object.entries(lock.testMatrix ?? {}).filter(([, e]) => Object.keys(e.tools).length + Object.keys(e.powershellModules).length > 0);
  return `${JSON.stringify({ version: 1, ...entries(lock), ...(matrix.length > 0 && { testMatrix: sorted(Object.fromEntries(matrix.map(([id, e]) => [id, entries(e)]))) }) }, null, 2)}\n`;
}

/** A profile starts with the entries of winspace.lock, so both use the same downloads. */
export async function readLock(project: string, profile = ""): Promise<Lock> {
  if (profile !== "") {
    const [base, own] = [await readFile(project, LOCK_FILE), await readFile(project, lockFile(profile))];
    const matrix = { ...base.testMatrix, ...own.testMatrix };
    return { ...overlay(base, own), ...(Object.keys(matrix).length > 0 && { testMatrix: matrix }) };
  }
  return readFile(project, LOCK_FILE);
}

const overlay = (below: LockEntries, above: LockEntries | undefined): LockEntries =>
  ({ tools: { ...below.tools, ...above?.tools }, powershellModules: { ...below.powershellModules, ...above?.powershellModules } });

/** What a combination of the test matrix has to use. */
export const lockFor = (lock: Lock, id: string): LockEntries => overlay(lock, lock.testMatrix?.[id]);

async function readFile(project: string, name: string): Promise<Lock> {
  try {
    return parseLock(await fs.readFile(path.join(project, name), "utf8"), name);
  } catch (e) {
    if (errorCode(e) === "ENOENT") return emptyLock();
    throw e;
  }
}

/** Combinations that no longer exist would stay forever. */
const known = (own: Lock, ids: string[]) => Object.fromEntries(Object.entries(own.testMatrix ?? {}).filter(([id]) => ids.includes(id)));

/** Entries of a session, which uses everything that is not only for the test matrix. "ids": combinations that exist. */
export async function replaceLock(project: string, entries: LockEntries, profile = "", ids: string[] = []): Promise<boolean> {
  return writeLock(project, { ...entries, testMatrix: known(await readFile(project, lockFile(profile)), ids) }, profile);
}

/** Adds entries, but removes none: a test run does not use everything that a session needs. */
export async function extendLock(project: string, entries: LockEntries, profile = "", ids: string[] = []): Promise<boolean> {
  const own = await readFile(project, lockFile(profile));
  return writeLock(project, { ...overlay(own, entries), testMatrix: known(own, ids) }, profile);
}

/**
 * Entries of a combination that terminals do not use. What is the same for all goes to the
 * common entries, if "isCommon" says so and nobody has added it yet.
 */
export async function extendMatrix(project: string, id: string, entries: LockEntries, profile: string, ids: string[], isCommon: (module: string) => boolean): Promise<boolean> {
  const own = await readFile(project, lockFile(profile));
  const usual = await readLock(project, profile);
  const all: Lock = { ...overlay(own, undefined), testMatrix: known(own, ids) };
  const differs = <T>(mine: Record<string, T>, common: Record<string, T>) => Object.fromEntries(Object.entries(mine).filter(([name, e]) => !isDeepStrictEqual(e, common[name])));
  for (const [name, entry] of Object.entries(entries.powershellModules)) {
    if (usual.powershellModules[name] === undefined && isCommon(name)) usual.powershellModules[name] = all.powershellModules[name] = entry;
  }
  all.testMatrix = { ...all.testMatrix, [id]: { tools: differs(entries.tools, usual.tools), powershellModules: differs(entries.powershellModules, usual.powershellModules) } };
  return writeLock(project, all, profile);
}

/** Writes the file only if its content changes. Returns whether it was written. */
export async function writeLock(project: string, lock: Lock, profile = ""): Promise<boolean> {
  const name = lockFile(profile);
  const file = path.join(project, name);
  const text = formatLock(lock);
  const old = await fs.readFile(file, "utf8").catch(() => undefined);
  // Git may have changed the line endings
  if (old?.replace(/\r\n/g, "\n") === text) return false;
  const draft = `${name}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.writeFile(path.join(project, draft), text, { flag: "wx" });
    await whileBusy(() => fs.rename(path.join(project, draft), file));
  } finally {
    await deleteDraft(project, draft);
  }
  return true;
}

/** For starts that may only use what the lock file names. "file" is the name of the lock file. */
export function outdatedLock(file: string, wanted: string, old: LockedDownload | LockedFolder | undefined): WinSpaceError {
  const source = old && ("path" in old ? ` from ${old.path}` : old.repository === undefined ? "" : ` from ${old.repository}`);
  return new WinSpaceError("LOCK_OUTDATED", `${file} does not match the configuration: ${wanted} is needed, but the file ${old ? `names version ${old.version}${source ?? ""}` : "does not name it"}. Start the space or the tests once without --locked and commit ${file}.`);
}

/**
 * Loads one download according to the lock file. An entry that fits is used unchanged,
 * so its checksum counts. Otherwise "resolve" names the source, and the result is the
 * new entry.
 */
export async function loadLocked(
  store: Store,
  old: LockedDownload | LockedFolder | undefined,
  wanted: { version: string; repository?: string },
  resolve: () => Promise<Artifact>,
  { fileOf, open, locked, ...options }: DownloadOptions & Pick<Artifact, "open"> & { fileOf?: (url: string) => string | undefined; locked?: { file: string; name: string } } = {},
): Promise<{ entry: LockedDownload; file: string }> {
  const fits = old !== undefined && "url" in old && old.version === wanted.version && old.repository === wanted.repository;
  if (!fits && locked) throw outdatedLock(locked.file, `${locked.name} ${wanted.version}`, old);
  const artifact = fits ? old : await resolve();
  const source = fileOf?.(artifact.url);
  const { file, sha256 } = await store.get({ url: artifact.url, ...(source !== undefined && { source }), ...(open && { open }), ...(artifact.sha256 !== undefined && { sha256: artifact.sha256 }) }, options);
  return { file, entry: { version: wanted.version, ...(wanted.repository !== undefined && { repository: wanted.repository }), url: artifact.url, sha256 } };
}

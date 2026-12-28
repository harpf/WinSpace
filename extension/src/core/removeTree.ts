import * as fs from "node:fs/promises";
import * as path from "node:path";

export interface RetryOptions {
  retries?: number;
  delayMs?: number;
  /** Stops between two files. */
  signal?: AbortSignal;
}

const BUSY = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY", "EMFILE", "ENFILE"]);

export function errorCode(e: unknown): string | undefined {
  return (e as NodeJS.ErrnoException | undefined)?.code;
}

/** Repeats an operation while virus scanners or ending processes still hold a file. */
export async function whileBusy<T>(operation: () => Promise<T>, { retries = 20, delayMs = 250, signal }: RetryOptions = {}): Promise<T> {
  for (let i = 0; ; i++) {
    signal?.throwIfAborted();
    try {
      return await operation();
    } catch (e) {
      if (i >= retries || !BUSY.has(errorCode(e) ?? "")) throw e;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

/** Kind of an entry itself, without following links. Junctions count as links. */
export async function kindOf(file: string): Promise<"missing" | "link" | "folder" | "file"> {
  try {
    const s = await fs.lstat(file);
    return s.isSymbolicLink() ? "link" : s.isDirectory() ? "folder" : "file";
  } catch (e) {
    if (errorCode(e) === "ENOENT") return "missing";
    throw e;
  }
}

/**
 * Deletes a folder with its content. Links and junctions are removed, never followed.
 *
 * Not exported to other features: call deleteSpace, emptyTrash or cleanFolders in
 * delete.ts, which check what may be deleted.
 */
export async function removeTree(target: string, options: RetryOptions = {}): Promise<void> {
  const kind = await kindOf(target);
  if (kind === "missing") return;
  if (kind !== "folder") return removeFile(target, options);
  const names = await whileBusy(() => fs.readdir(target), options);
  // Limited, because node_modules can hold a hundred thousand files
  const next = names[Symbol.iterator]();
  const worker = async () => {
    for (const name of next) await removeTree(path.join(target, name), options);
  };
  await Promise.all(Array.from({ length: Math.min(8, names.length) }, worker));
  await whileBusy(() => ignoreMissing(fs.rmdir(target)), options);
}

async function removeFile(file: string, options: RetryOptions): Promise<void> {
  options.signal?.throwIfAborted();
  try {
    await ignoreMissing(fs.unlink(file));
  } catch (e) {
    if (!BUSY.has(errorCode(e) ?? "")) throw e;
    // Read-only files, for example from Git, cannot be deleted on Windows. Never for
    // links: chmod would change the file they point to.
    if ((await kindOf(file)) === "file") await fs.chmod(file, 0o666).catch(() => undefined);
    await whileBusy(() => ignoreMissing(fs.unlink(file)), options);
  }
}

async function ignoreMissing(operation: Promise<void>): Promise<void> {
  try {
    await operation;
  } catch (e) {
    if (errorCode(e) !== "ENOENT") throw e;
  }
}

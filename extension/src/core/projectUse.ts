import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { cleanFolders, isRunning, isSpaceName, realSubfolder } from "./delete.ts";
import { WinSpaceError } from "./errors.ts";
import { findGit, gitInfo } from "./git.ts";
import { gitFolder } from "./minGit.ts";
import { parseCleanPath } from "./projectPath.ts";
import type { RetryOptions } from "./removeTree.ts";
import type { Space } from "./space.ts";

/**
 * Spaces of several profiles, windows and calls work in the same project folder. "clean" must not
 * remove a folder that another space uses, see P23 in docs/problems.md. Each space for a session
 * therefore leaves a note about its project in its own folder. The note disappears with the space.
 */

const FILE = "project-use.json";
const POLL_MS = 200;
/** A window that is reloaded can still be ending its old space. */
const GRACE_MS = 8_000;
const LOCK_MS = 30_000;

interface Use {
  /** Folders as Windows compares them, see "same". */
  project: string;
  clean: string[];
  /** "preparing": it is still removing or creating files in the project. */
  state: "preparing" | "using";
  /** Has commands under "setup", which usually write into the project. */
  setup: boolean;
  /** For messages. */
  profile: string;
}

export interface UseOptions {
  project: string;
  profile: string;
  clean: string[];
  setup: boolean;
  signal: AbortSignal;
  log: (text: string) => void;
  /** For tests. */
  graceMs?: number;
  retry?: RetryOptions;
}

/**
 * Announces that a space works in the project, and removes the folders under "clean" before. Other
 * spaces of the project start only after the returned function was called, which is after "setup".
 */
export async function useProject(root: string, space: Space, { project, profile, clean, setup, signal, log, graceMs = GRACE_MS, retry }: UseOptions): Promise<() => Promise<void>> {
  const base = await fs.realpath(project);
  const targets = clean.map((entry) => {
    const parsed = parseCleanPath(entry);
    if ("reason" in parsed) throw new WinSpaceError("CLEAN_REFUSED", `"${entry}" was not cleaned: it ${parsed.reason}. Nothing was deleted.`);
    return same(path.join(base, ...parsed.segments));
  });
  const note = path.join(space.paths.root, FILE);
  const write = async (state: Use["state"]) => {
    await fs.writeFile(`${note}.tmp`, JSON.stringify({ project: same(base), clean: targets, setup, state, profile } satisfies Use));
    await fs.rename(`${note}.tmp`, note);
  };

  const start = Date.now();
  let waiting = false;
  for (;;) {
    signal.throwIfAborted();
    const obstacle = await exclusive(root, signal, async () => {
      const others = await usesOf(root, space.id);
      // Whoever is just changing something that belongs to this project comes first
      if (others.some((o) => o.state === "preparing" && [...o.clean, ...(o.setup ? [o.project] : [])].some((c) => overlaps(c, same(base))))) return "preparing";
      const user = others.find((o) => targets.some((t) => overlaps(t, o.project)));
      if (user) return user;
      await write("preparing");
      return undefined;
    });
    if (obstacle === undefined) break;
    if (obstacle !== "preparing" && Date.now() - start >= graceMs) {
      throw new WinSpaceError("CLEAN_REFUSED", `${clean.map((c) => `"${c}"`).join(", ")} cannot be cleaned, because another space works in this project: ${obstacle.profile === "" ? "without a profile" : `profile "${obstacle.profile}"`}. End it first, or use a profile with "clean: []"${setup ? " and \"setup: []\"" : ""} to work beside it. Nothing was deleted.`);
    }
    if (!waiting) log("Waiting for another space of this project");
    waiting = true;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  const done = () => write("using");
  if (targets.length === 0) return done;
  // A project that lists Git does not need it on the computer
  const git = (await findGit()) ?? (await findGit({ PATH: gitFolder(space.paths.tools) }));
  let removed: string[];
  try {
    removed = await cleanFolders(base, clean, git === undefined ? undefined : gitInfo(git, base), { ...retry, signal });
  } catch (e) {
    // Otherwise others would wait for the end of a preparation that does not go on
    await endUse(space.paths.root);
    throw e;
  }
  log(removed.length > 0 ? `Removed from the project: ${removed.join(", ")}` : "Nothing to remove from the project");
  return done;
}

/** Windows does not distinguish upper and lower case in names of folders. */
const same = (folder: string) => (process.platform === "win32" ? folder.toLowerCase() : folder);

/** Whether one of two folders contains the other, or both are the same. */
export function overlaps(a: string, b: string): boolean {
  const inside = (folder: string, other: string) => {
    const relative = path.relative(folder, other);
    return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  };
  return inside(a, b) || inside(b, a);
}

async function usesOf(root: string, own: string): Promise<Use[]> {
  const spaces = await realSubfolder(root, "spaces");
  const found = await Promise.all((await fs.readdir(spaces)).map(async (id) => {
    if (id === own || !isSpaceName(id) || !isRunning(Number(id.split("-")[0]))) return [];
    // Without a note, the space is for a test run, is still being created or is just being deleted
    return fs.readFile(path.join(spaces, id, FILE), "utf8").then((text) => [JSON.parse(text) as Use], () => []);
  }));
  return found.flat();
}

/**
 * Runs an action that no other process of the same root folder runs at the same time. The lock is a
 * named pipe: Windows removes it with its process, so it can never stay behind like a file.
 */
export async function exclusive<T>(root: string, signal: AbortSignal, action: () => Promise<T>, timeoutMs = LOCK_MS): Promise<T> {
  const name = `winspace-lock-${createHash("sha256").update(same(await fs.realpath(root))).digest("hex").slice(0, 32)}`;
  const address = process.platform === "win32" ? `\\\\.\\pipe\\${name}` : `\0${name}`;
  for (const end = Date.now() + timeoutMs; ; await new Promise((r) => setTimeout(r, 20))) {
    signal.throwIfAborted();
    const server = net.createServer((socket) => socket.destroy());
    const taken = await new Promise<boolean>((resolve, reject) => {
      server.once("error", (e: NodeJS.ErrnoException) => {
        // EACCES: the pipe exists and belongs to a process with other rights
        if (e.code === "EADDRINUSE" || e.code === "EACCES") resolve(false);
        else reject(e);
      });
      server.listen(address, () => resolve(true));
    });
    if (!taken) {
      if (Date.now() >= end) throw new WinSpaceError("SPACE_BUSY", "Another process of WinSpace does not finish its work on this project. Try again.");
      continue;
    }
    try {
      return await action();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

/** The space does not work in the project any more, even if its folder cannot be deleted yet. */
export async function endUse(space: string): Promise<void> {
  await fs.rm(path.join(space, FILE), { force: true, maxRetries: 5 }).catch(() => undefined);
}

import { spawn } from "node:child_process";
import * as path from "node:path";
import type { Space } from "./space.ts";

export interface Command {
  /** Full path of the program. Names without a path would also be searched in the project. */
  file: string;
  args: string[];
  cwd: string;
}

export interface ProcessIO {
  onOutput?: (text: string) => void;
  signal?: AbortSignal;
}

/** After the end of a program, its children can keep the output open. */
const OUTPUT_GRACE_MS = 2000;

/**
 * Runs a program in a space without a window and waits for its end. A cancel ends the
 * program with everything it started and rejects with the reason of the signal.
 */
export async function run(space: Space, command: Command, { onOutput, signal }: ProcessIO = {}): Promise<{ code: number }> {
  signal?.throwIfAborted();
  if (!path.isAbsolute(command.file)) throw new Error(`"${command.file}" is not a full path.`);
  if (space.disposed) throw new Error("The space has already ended.");
  const child = spawn(command.file, command.args, {
    cwd: command.cwd,
    env: space.env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    // Elsewhere a group is needed to end the children too
    detached: process.platform !== "win32",
  });
  const pid = child.pid;
  if (pid !== undefined) space.track(pid);
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8");
    stream.on("data", (text: string) => onOutput?.(text));
  }
  let killed: Promise<void> | undefined;
  const cancel = () => {
    if (pid !== undefined) killed = killTree(pid);
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const code = await new Promise<number>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", () => {
        setTimeout(() => {
          child.stdout.destroy();
          child.stderr.destroy();
        }, OUTPUT_GRACE_MS).unref();
      });
      child.once("close", (exitCode) => resolve(exitCode ?? -1));
    });
    await killed;
    signal?.throwIfAborted();
    return { code };
  } finally {
    signal?.removeEventListener("abort", cancel);
    if (pid !== undefined) space.untrack(pid);
  }
}

/** Ends a process and everything it started. Does nothing if it has already ended. */
export async function killTree(pid: number): Promise<void> {
  if (process.platform !== "win32") {
    for (const target of [-pid, pid]) {
      try {
        process.kill(target, "SIGKILL");
      } catch {
        // already ended
      }
    }
    return;
  }
  const taskkill = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
  await new Promise<void>((resolve) => {
    const child = spawn(taskkill, ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    child.once("error", () => resolve());
    child.once("exit", () => resolve());
  });
}

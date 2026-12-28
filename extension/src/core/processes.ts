import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { Space } from "./space.ts";

export interface Command {
  /** Full path of the program. Names without a path would also be searched in the project. */
  file: string;
  args: string[];
  cwd: string;
  /** The arguments already have the quotes that the program expects. Only for Windows. */
  verbatim?: boolean;
  /** Added to the variables of the space. */
  env?: Record<string, string>;
  /** Only for variables that the space does not have. */
  defaults?: Record<string, string>;
}

export interface ProcessIO {
  /** The program uses input and output of this process directly. "onOutput" gets nothing then. */
  inherit?: boolean;
  onOutput?: (text: string) => void;
  /** Passes on input and output unchanged. "onOutput" gets nothing then. */
  relay?: {
    input: (stdin: NodeJS.WritableStream) => void;
    /** The program waits until a returned promise resolves. */
    output: (stream: "stdout" | "stderr", data: Buffer) => Promise<void> | undefined;
  };
  signal?: AbortSignal;
}

/** After the end of a program, its children can keep the output open. */
const OUTPUT_GRACE_MS = 2000;

/**
 * Runs a program in a space without a window and waits for its end. A cancel ends the
 * program with everything it started and rejects with the reason of the signal.
 */
export async function run(space: Space, command: Command, { inherit = false, onOutput, relay, signal }: ProcessIO = {}): Promise<{ code: number }> {
  signal?.throwIfAborted();
  if (!path.isAbsolute(command.file)) throw new Error(`"${command.file}" is not a full path.`);
  await space.guarded();
  signal?.throwIfAborted();
  if (space.disposed) throw new Error("The space has already ended.");
  const child = spawn(command.file, command.args, {
    cwd: command.cwd,
    env: { ...command.defaults, ...space.env, ...command.env },
    windowsHide: !inherit,
    windowsVerbatimArguments: command.verbatim === true,
    stdio: inherit ? "inherit" : [relay ? "pipe" : "ignore", "pipe", "pipe"],
    // Elsewhere a group is needed to end the children too
    detached: process.platform !== "win32",
  });
  const pid = child.pid;
  if (pid !== undefined) space.track(pid);
  let waiting = 0;
  for (const name of ["stdout", "stderr"] as const) {
    const stream = child[name];
    if (relay) {
      stream?.on("data", (data: Buffer) => {
        const wait = relay.output(name, data);
        if (!wait) return;
        waiting++;
        stream.pause();
        void wait.then(() => {
          waiting--;
          stream.resume();
        });
      });
      continue;
    }
    stream?.setEncoding("utf8");
    stream?.on("data", (text: string) => onOutput?.(text));
  }
  if (relay && child.stdin) {
    // The program can end before it has read everything
    child.stdin.on("error", () => undefined);
    relay.input(child.stdin);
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
        const stop = () => {
          if (waiting > 0) return void setTimeout(stop, OUTPUT_GRACE_MS).unref();
          child.stdout?.destroy();
          child.stderr?.destroy();
        };
        setTimeout(stop, OUTPUT_GRACE_MS).unref();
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

/** Finds a program in PATH of the space as Windows does, but never in the current folder. */
export async function findProgram(env: Readonly<Record<string, string>>, name: string, cwd: string): Promise<string | undefined> {
  const windows = process.platform === "win32";
  const variable = (key: string) => Object.entries(env).find(([n]) => n.toUpperCase() === key)?.[1] ?? "";
  const folders = /[\\/]/.test(name) ? [cwd] : variable("PATH").split(path.delimiter).filter(Boolean);
  const endings = windows && path.extname(name) === "" ? variable("PATHEXT").split(";").filter(Boolean) : [""];
  for (const folder of folders) {
    for (const ending of endings) {
      const file = path.resolve(folder, name + ending);
      if (await fs.stat(file).then((s) => s.isFile(), () => false)) return file;
    }
  }
  return undefined;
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

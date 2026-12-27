import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import * as path from "node:path";
import { createInterface } from "node:readline";
import { isRunning } from "./delete.ts";

/** The first PowerShell after a start of Windows can need more than 15 seconds. No process waits longer for the guard. */
const WAIT_MS = 15_000;
/** After this time the guard is given up. */
const START_MS = 120_000;

/**
 * Ends programs that have detached themselves from the process that started them (P20). A hidden
 * Windows PowerShell holds a job object with all processes of a space. Windows ends them when that
 * PowerShell ends, also if WinSpace crashes. If it cannot start, killTree alone has to be enough.
 */
export class Guard {
  /** Whether it works. Never rejects. */
  readonly ready: Promise<boolean>;
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #ended: Promise<void>;
  readonly #answers = new Map<string, (ok: boolean) => void>();
  readonly #log: (text: string) => void;
  #ending = false;

  /** "env" is the environment of the space, so that PowerShell writes nothing to the user profile. */
  constructor(scripts: string, env: Record<string, string>, log: (text: string) => void) {
    this.#log = log;
    const system = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    this.#child = spawn(path.join(system, "WindowsPowerShell", "v1.0", "powershell.exe"), [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", path.join(scripts, "Guard.ps1"),
    ], { env, cwd: system, windowsHide: true }); // not in the space, its folder has to be deleted
    let errors = "";
    this.#child.stderr.setEncoding("utf8").on("data", (text: string) => (errors += text));
    // Writing to a guard that has just ended must not end WinSpace
    this.#child.stdin.on("error", () => undefined);
    let started: (ok: boolean) => void = () => undefined;
    this.ready = new Promise((resolve) => (started = resolve));
    const timer = setTimeout(() => {
      errors ||= "no answer";
      this.#child.kill();
    }, START_MS);
    this.#ended = new Promise((resolve) => {
      const end = (reason: string) => {
        clearTimeout(timer);
        started(false);
        for (const answer of this.#answers.values()) answer(false);
        this.#answers.clear();
        if (!this.#ending) log(`Programs that detach themselves may survive the end of the space, because its guard does not run: ${reason.trim().split(/\r?\n/)[0] ?? ""}`);
        this.#ending = true;
        resolve();
      };
      this.#child.once("error", (e) => end(e.message));
      this.#child.once("close", (code) => end(errors || `ended with ${code}`));
    });
    createInterface({ input: this.#child.stdout }).on("line", (line) => {
      if (line === "ready") {
        clearTimeout(timer);
        started(true);
        return;
      }
      const [pid = "", ok] = line.split(" ");
      this.#answers.get(pid)?.(ok === "True");
      this.#answers.delete(pid);
    });
  }

  /** Waits until the guard works, but not for long. Processes are added later then. */
  async soon(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.ready, new Promise((resolve) => (timer = setTimeout(resolve, WAIT_MS)))]);
    clearTimeout(timer);
  }

  /** Adds a process and everything it starts from now on. */
  async add(pid: number): Promise<boolean> {
    if (!(await this.ready) || this.#ending) return false;
    const ok = await new Promise<boolean>((resolve) => {
      this.#answers.set(String(pid), resolve);
      this.#child.stdin.write(`${pid}\n`);
    });
    if (!ok && !this.#ending && isRunning(pid)) this.#log(`Process ${pid} could not be added to the guard of the space. Programs that detach themselves from it may survive.`);
    return ok;
  }

  /** Ends all processes that were added, and the guard itself. */
  end(): Promise<void> {
    this.#ending = true;
    this.#child.kill();
    return this.#ended;
  }
}

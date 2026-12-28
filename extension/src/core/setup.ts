import * as path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { WinSpaceError } from "./errors.ts";
import { run, type Command } from "./processes.ts";
import type { Space } from "./space.ts";

/** Lines of output that an error carries. */
const TAIL = 30;

export interface SetupOptions {
  signal: AbortSignal;
  /** Gets every line of output while the commands run. */
  log: (text: string) => void;
  onStep: (step: string) => void;
}

/** Runs the commands under "setup" one after the other in the project folder. The first error stops. */
export async function runSetup(space: Space, project: string, commands: string[], { signal, log, onStep }: SetupOptions): Promise<void> {
  // cmd.exe cannot work there. It would run the commands in the folder of Windows instead
  if (process.platform === "win32" && /^[\\/]{2}/.test(project)) throw new WinSpaceError("SETUP_FAILED", `"setup" cannot run, because cmd.exe does not support the project folder ${project}. Connect the share to a drive letter and open the project there.`);
  for (const [i, command] of commands.entries()) {
    const name = `Setup ${i + 1} of ${commands.length}: ${command}`;
    onStep(name);
    const start = performance.now();
    const tail: string[] = [];
    const lines = splitLines((line) => {
      log(`  ${line}`);
      tail.push(line);
      if (tail.length > TAIL) tail.shift();
    });
    const { code } = await run(space, shellCommand(command, project), { signal, onOutput: lines.write });
    lines.end();
    log(`${name}: ${((performance.now() - start) / 1000).toFixed(1)} s`);
    if (code !== 0) throw new WinSpaceError("SETUP_FAILED", `The setup command "${command}" failed with exit code ${code}.`, { details: tail.join("\n") });
  }
}

/** Runs a line as the command prompt does. */
export function shellCommand(line: string, cwd: string): Command {
  if (process.platform !== "win32") return { file: "/bin/sh", args: ["-c", line], cwd };
  const system = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  // /d: no commands from the registry. /s: only the outer quotes are removed. The code page makes
  // cmd.exe and Windows PowerShell write UTF-8. It ends with the hidden console of this command.
  return { file: path.join(system, "cmd.exe"), args: ["/d", "/s", "/c", `"${path.join(system, "chcp.com")} 65001 >nul & ${line}"`], cwd, verbatim: true };
}

/** Passes on complete lines without colors. A progress display that returns to the start of its line gives one line each time. */
export function splitLines(onLine: (line: string) => void): { write: (text: string) => void; end: () => void } {
  let rest = "";
  const pass = (line: string) => {
    const text = stripVTControlCharacters(line).trimEnd();
    if (text !== "") onLine(text);
  };
  return {
    write: (text) => {
      const parts = (rest + text).split(/\r\n|\n|\r(?=[^\n])/);
      rest = parts.pop() ?? "";
      parts.forEach(pass);
    },
    end: () => {
      pass(rest);
      rest = "";
    },
  };
}

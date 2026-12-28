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
  if (commands.length > 0) checkFolder(project, "\"setup\"");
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

/** cmd.exe cannot work on a share. It would run the commands in the folder of Windows instead. */
export function checkFolder(project: string, what: string): void {
  if (process.platform === "win32" && /^[\\/]{2}/.test(project)) throw new WinSpaceError("SETUP_FAILED", `${what} cannot run, because cmd.exe does not support the project folder ${project}. Connect the share to a drive letter and open the project there.`);
}

/**
 * Runs a line as the command prompt does, with the code page for UTF-8. cmd.exe looks at the code
 * page only when it starts, so a first one changes it and a second one runs the line, see P38. The
 * first one gets the line through a variable with "!": it is inserted after the first one has looked
 * for "&", quotes and "%", so all of them reach the second one unchanged. Python ignores the code
 * page if its output goes into a pipe, and has a variable of its own. Git and its login program would
 * wait for an answer that nobody can give, on a server even in a window that nobody sees.
 */
export function shellCommand(line: string, cwd: string): Command {
  if (process.platform !== "win32") return { file: "/bin/sh", args: ["-c", line], cwd };
  const system = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const cmd = path.join(system, "cmd.exe");
  // /d: no commands from the registry. /s: only the outer quotes are removed
  return {
    file: cmd, cwd, verbatim: true, env: { WINSPACE_COMMAND: line },
    defaults: { PYTHONIOENCODING: "utf-8", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
    args: ["/d", "/v:on", "/s", "/c", `""${path.join(system, "chcp.com")}" 65001 >nul & "${cmd}" /d /v:off /s /c "!WINSPACE_COMMAND!""`],
  };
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

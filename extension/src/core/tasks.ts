import { WinSpaceError } from "./errors.ts";
import { run } from "./processes.ts";
import { checkFolder, shellCommand } from "./setup.ts";
import type { Space } from "./space.ts";

export interface TaskIO {
  signal: AbortSignal;
  /** Gets the output as a terminal expects it. */
  write: (text: string) => void;
}

/** Runs the command of a task in a space and returns its exit code. */
export async function runTask(space: Space, project: string, command: string, { signal, write }: TaskIO): Promise<number> {
  checkFolder(project, "The task");
  const start = shellCommand(command, project);
  const terminal = terminalText(write);
  try {
    return (await run(space, { ...start, env: { ...start.env, ...colors(space.env) } }, { signal, onOutput: terminal })).code;
  } catch (e) {
    if (space.disposed && !signal.aborted) throw new WinSpaceError("SPACE_NOT_FOUND", "The space has ended.", { cause: e });
    throw e;
  }
}

/** The output goes through a pipe, where many programs leave out colors unless they are asked for them. */
function colors(env: Readonly<Record<string, string>>): Record<string, string> {
  return Object.keys(env).some((name) => name.toUpperCase() === "NO_COLOR") ? {} : { FORCE_COLOR: "1", CLICOLOR_FORCE: "1" };
}

/** A terminal goes down one line at "\n", but stays in its column. */
export function terminalText(write: (text: string) => void): (text: string) => void {
  let last = "";
  return (text) => {
    if (text === "") return;
    write(text.replace(/\n/g, (_, at: number) => ((at === 0 ? last : text[at - 1]) === "\r" ? "\n" : "\r\n")));
    last = text.at(-1) ?? "";
  };
}

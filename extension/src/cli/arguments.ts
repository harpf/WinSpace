import { isSpaceName } from "../core/delete.ts";

/** The command was called wrongly. */
export class UsageError extends Error {}

export interface Options {
  /** One of COMMANDS. */
  command: string;
  project: string | undefined;
  profile: string;
  powershell: string | undefined;
  root: string | undefined;
  allowHttp: string[];
  json: boolean;
  junit: string | undefined;
  coverage: string | undefined;
  /** Address of a repository and the variable with its login. */
  logins: { address: string; variable: string }[];
  quiet: boolean;
  locked: boolean;
  /** Kept space for "run" and "exec". */
  space: string | undefined;
  /** Minutes without a call after which a kept space ends. */
  idle: number;
  /** Text for "run". */
  text: string | undefined;
  /** Everything that is not an option. */
  rest: string[];
}

const PROJECT = ["project", "profile", "allow-http"];
const COMMANDS: Record<string, string[]> = {
  check: [...PROJECT, "json"],
  test: [...PROJECT, "powershell", "json", "junit", "coverage", "locked", "login"],
  run: [...PROJECT, "powershell", "command", "locked", "login", "space"],
  exec: [...PROJECT, "locked", "login", "space"],
  start: [...PROJECT, "locked", "login", "json", "idle"],
  list: ["json"],
  end: [],
};
const COMMON = ["root", "quiet"];
/** A kept space has decided about these when it started. */
const FIXED = [...PROJECT, "locked", "login"];
const MAX_IDLE = 24 * 60;
const REPEATED = new Set(["allow-http", "login"]);
const FLAGS = new Set(["json", "quiet", "locked"]);

/** Behind the first word of "run" and "exec", everything belongs to the called program. */
export function parseArguments(args: string[]): Options {
  const [command = "", ...left] = args;
  const own = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (!own) throw new UsageError(command === "" ? "A command is missing." : `Unknown command "${command}".`);
  const passes = command === "run" || command === "exec";
  const values = new Map<string, string[]>();
  const rest: string[] = [];
  while (left.length > 0) {
    const arg = left.shift() ?? "";
    if (arg === "--") {
      rest.push(...left.splice(0));
    } else if (!arg.startsWith("-") || arg === "-") {
      rest.push(arg, ...(passes ? left.splice(0) : []));
    } else {
      const [, long = "", inline] = /^--([a-z-]+)(?:=(.*))?$/s.exec(arg === "-c" ? "--command" : arg) ?? [];
      if (![...COMMON, ...own].includes(long)) throw new UsageError(`"${command}" has no option ${arg.split("=")[0] ?? arg}.`);
      if (FLAGS.has(long)) {
        if (inline !== undefined) throw new UsageError(`--${long} takes no value.`);
        values.set(long, [""]);
        continue;
      }
      const value = inline ?? left.shift();
      if (value === undefined || value === "") throw new UsageError(`--${long} needs a value.`);
      if (!REPEATED.has(long) && values.has(long)) throw new UsageError(`--${long} is given twice.`);
      values.set(long, [...(values.get(long) ?? []), value]);
    }
  }
  const one = (name: string) => values.get(name)?.[0];
  const text = one("command");
  if (command === "run" && (text === undefined) === (rest.length === 0)) throw new UsageError("\"run\" needs either a script or -c with a text.");
  if (command === "exec" && rest.length === 0) throw new UsageError("\"exec\" needs a program.");
  if (["check", "start", "list"].includes(command) && rest.length > 0) throw new UsageError(`Unexpected "${rest[0] ?? ""}".`);
  if (command === "end" && (rest.length !== 1 || !isSpaceName(rest[0] ?? ""))) throw new UsageError("\"end\" needs the ID of a space.");
  const space = one("space");
  if (space !== undefined) {
    if (!isSpaceName(space)) throw new UsageError(`"${space}" is not the ID of a space.`);
    const fixed = FIXED.find((name) => values.has(name));
    if (fixed !== undefined) throw new UsageError(`--${fixed} belongs to "winspace start", a kept space cannot change it.`);
  }
  const idle = Number(one("idle") ?? 30);
  if (!Number.isInteger(idle) || idle < 1 || idle > MAX_IDLE) throw new UsageError(`--idle needs a number of minutes from 1 to ${MAX_IDLE}.`);
  const logins = (values.get("login") ?? []).map((value) => {
    // An address can contain "=" too
    const [, address = "", variable = ""] = /^(.+)=([A-Za-z_][A-Za-z0-9_]*)$/.exec(value) ?? [];
    // The value is not repeated, in case somebody has written the token itself
    if (address === "") throw new UsageError("--login needs the form <address>=<name of an environment variable>.");
    return { address, variable };
  });
  return {
    command, text, logins, space, idle, coverage: one("coverage"), rest, project: one("project"), profile: one("profile") ?? "", powershell: one("powershell"), root: one("root"),
    allowHttp: values.get("allow-http") ?? [], json: values.has("json"), junit: one("junit"), quiet: values.has("quiet"), locked: values.has("locked"),
  };
}

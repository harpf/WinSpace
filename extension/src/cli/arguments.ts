/** The command was called wrongly. */
export class UsageError extends Error {}

export interface Options {
  /** "check", "test", "run" or "exec". */
  command: string;
  project: string | undefined;
  profile: string;
  powershell: string | undefined;
  root: string | undefined;
  allowHttp: string[];
  json: boolean;
  junit: string | undefined;
  quiet: boolean;
  locked: boolean;
  /** Text for "run". */
  text: string | undefined;
  /** Everything that is not an option. */
  rest: string[];
}

const COMMANDS: Record<string, string[]> = {
  check: ["json"],
  test: ["powershell", "json", "junit", "locked"],
  run: ["powershell", "command", "locked"],
  exec: ["locked"],
};
const COMMON = ["project", "profile", "root", "allow-http", "quiet"];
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
      if (long !== "allow-http" && values.has(long)) throw new UsageError(`--${long} is given twice.`);
      values.set(long, [...(values.get(long) ?? []), value]);
    }
  }
  const one = (name: string) => values.get(name)?.[0];
  const text = one("command");
  if (command === "run" && (text === undefined) === (rest.length === 0)) throw new UsageError("\"run\" needs either a script or -c with a text.");
  if (command === "exec" && rest.length === 0) throw new UsageError("\"exec\" needs a program.");
  if (command === "check" && rest.length > 0) throw new UsageError(`Unexpected "${rest[0] ?? ""}".`);
  return {
    command, text, rest, project: one("project"), profile: one("profile") ?? "", powershell: one("powershell"), root: one("root"),
    allowHttp: values.get("allow-http") ?? [], json: values.has("json"), junit: one("junit"), quiet: values.has("quiet"), locked: values.has("locked"),
  };
}

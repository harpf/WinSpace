import * as path from "node:path";
import { main } from "./main.ts";
import { keep, KEEP } from "./start.ts";

declare const WINSPACE_VERSION: string;

const control = new AbortController();
// Without this, Ctrl+C would end this process before it has deleted the space
for (const name of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) process.on(name, () => control.abort(new Error("Cancelled")));

const scripts = path.join(import.meta.dirname, "scripts");
const action = () => (process.argv[2] === KEEP && process.send ? keep(scripts, control.signal).then(() => 0) : main(process.argv.slice(2), {
  cwd: process.cwd(),
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  signal: control.signal,
  // A terminal would wait for the end of an input that nobody closes
  stdin: () => (process.stdin.isTTY ? undefined : process.stdin),
  scripts,
  self: process.argv[1] ?? "",
  version: typeof WINSPACE_VERSION === "string" ? WINSPACE_VERSION : "",
}));

void action().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  return 125;
}).then((code) => {
  // Written output can still be on its way
  process.stdout.write("", () => process.stderr.write("", () => process.exit(code)));
});

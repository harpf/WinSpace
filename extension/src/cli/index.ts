import * as path from "node:path";
import { main } from "./main.ts";

declare const WINSPACE_VERSION: string;

const control = new AbortController();
// Without this, Ctrl+C would end this process before it has deleted the space
for (const name of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) process.on(name, () => control.abort(new Error("Cancelled")));

void main(process.argv.slice(2), {
  cwd: process.cwd(),
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  signal: control.signal,
  scripts: path.join(import.meta.dirname, "scripts"),
  version: WINSPACE_VERSION,
}).catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
  return 125;
}).then((code) => {
  // Written output can still be on its way
  process.stdout.write("", () => process.stderr.write("", () => process.exit(code)));
});

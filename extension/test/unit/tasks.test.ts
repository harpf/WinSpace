import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createSpace, type Space } from "../../src/core/space.ts";
import { runTask, terminalText } from "../../src/core/tasks.ts";
import { code } from "./expect.ts";

let tmp: string, space: Space | undefined;
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
});
afterEach(async () => {
  await space?.dispose();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
});
const node = (script: string) => `"${process.execPath}" -e "${script}"`;
const task = async (command: string, env: Record<string, string> = {}, signal = new AbortController().signal) => {
  space = await createSpace(path.join(tmp, "root"), { kind: "session", project: tmp, tools: [], env });
  let output = "";
  const run = runTask(space, tmp, command, { signal, write: (t) => (output += t) });
  return { run, output: () => output };
};

describe("tasks", () => {
  it("return output for a terminal and the exit code", async () => {
    const { run, output } = await task(node("console.log('a\\nä'); process.exitCode = 4"));
    assert.equal(await run, 4);
    assert.equal(output(), "a\r\nä\r\n");
  });

  it("ask programs for colors, unless the project does not want them", async () => {
    const show = node("console.log(process.env.FORCE_COLOR, process.env.CLICOLOR_FORCE)");
    const colored = await task(show);
    await colored.run;
    assert.equal(colored.output(), "1 1\r\n");
    await space?.dispose();
    const plain = await task(show, { NO_COLOR: "1" });
    await plain.run;
    assert.equal(plain.output(), "undefined undefined\r\n");
  });

  it("can be cancelled, and say when the space has ended", async () => {
    const control = new AbortController();
    const wait = node("console.log('up'); setInterval(() => {}, 1000)");
    const cancelled = await task(wait, {}, control.signal);
    const rejected = assert.rejects(cancelled.run, /Stop/);
    while (!cancelled.output().includes("up")) await new Promise((r) => setTimeout(r, 20));
    control.abort(new Error("Stop"));
    await rejected;
    await space?.dispose();
    const { run } = await task("echo x");
    const settled = run.catch(() => undefined);
    await space?.dispose();
    await settled;
    assert.ok(space);
    await assert.rejects(runTask(space, tmp, "echo x", { signal: new AbortController().signal, write: () => undefined }), code("SPACE_NOT_FOUND"));
  });
});

it("ends lines for a terminal, however the output arrives", () => {
  const all: string[] = [];
  const write = terminalText((t) => all.push(t));
  for (const part of ["a\n", "\nb\r", "\nc\r\n", "", "\n10%\r20%"]) write(part);
  assert.equal(all.join(""), "a\r\n\r\nb\r\nc\r\n\r\n10%\r20%");
});

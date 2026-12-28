import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parseConfig } from "../../src/core/config.ts";
import { isRunning } from "../../src/core/delete.ts";
import { WinSpaceError } from "../../src/core/errors.ts";
import { HttpClient } from "../../src/core/http.ts";
import { prepareSpace } from "../../src/core/prepare.ts";
import { splitLines } from "../../src/core/setup.ts";
import { code } from "./expect.ts";

const windows = process.platform === "win32";
let tmp: string, root: string, project: string, log: string[], steps: string[];
beforeEach(async () => {
  // "&" and "^" mean something for cmd.exe
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä & ^-")));
  [root, project, log, steps] = [path.join(tmp, "root"), path.join(tmp, "my project"), [], []];
  await fs.mkdir(project);
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

const quoted = `"${process.execPath}"`;
/** A command that runs a script of the project with Node. */
const script = async (name: string, text: string, args = "") => {
  await fs.writeFile(path.join(project, name), text);
  return `${quoted} ${name}${args}`;
};
const prepare = async (setup: string[], signal = new AbortController().signal) => {
  await fs.writeFile(path.join(project, "winspace.yaml"), `version: 1\nname: x\nenv: { MINE: "\${space}" }\nsetup: ${JSON.stringify(setup)}\n`);
  return prepareSpace({ project, profile: "", root, scripts: "", http: new HttpClient(), readRules: () => Promise.resolve({}), log: (t) => log.push(t) }, { signal, onStep: (s) => steps.push(s) });
};

describe("setup", () => {
  it("runs in order, in the project folder and with the variables of the space", async () => {
    const show = await script("show.js", "const { TEMP, TMPDIR, MINE, WINSPACE } = process.env; console.log(JSON.stringify([process.cwd(), (TEMP ?? TMPDIR).startsWith(WINSPACE), MINE === WINSPACE, process.argv.slice(2)])); require('fs').writeFileSync('done.txt', 'x')", " \"a b\" \"c&d\"");
    const { space } = await prepare([show, `${quoted} -e "console.log(require('fs').existsSync('done.txt') ? 'München 日本' : 'missing')"`]);
    assert.deepEqual(JSON.parse(log.find((l) => l.startsWith("  [")) ?? ""), [project, true, true, ["a b", "c&d"]]);
    assert.ok(log.includes("  München 日本"), log.join("\n"));
    assert.equal(steps.filter((s) => s.startsWith("Setup")).length, 2);
    assert.match(steps.at(-1) ?? "", /^Setup 2 of 2: /);
    assert.match(log.join("\n"), /^Setup 1 of 2: .*: \d+\.\d s$/m);
    await space.dispose();
  });

  it("understands what the command prompt understands", async () => {
    const mark = await script("mark.js", "require('fs').appendFileSync('marks.txt', process.argv[2])", " a");
    const { space } = await prepare([`${mark} && ${quoted} mark.js b`, `${quoted} -e "process.exit(1)" || ${quoted} mark.js c`, windows ? "echo Grüße>text.txt& type text.txt" : "echo Grüße>text.txt; cat text.txt"]);
    assert.equal(await fs.readFile(path.join(project, "marks.txt"), "utf8"), "abc");
    assert.ok(log.includes("  Grüße"), log.join("\n"));
    await space.dispose();
    if (!windows) return;
    const second = await prepare(["echo 1 %OS% %MISSING% ^& \"a&b\" 100%% hi! !OS! (x)", "(echo 2& echo \"3)\") & if exist mark.js (echo 4) else echo 5", "set X=6& call echo %^X%", "echo %WINSPACE_COMMAND:~0,6%"]);
    await second.space.dispose();
    const seen = log.slice(log.findIndex((l) => l.startsWith("  1 "))).filter((l) => l.startsWith("  "));
    assert.deepEqual(seen, ["  1 Windows_NT %MISSING% & \"a&b\" 100%% hi! !OS! (x)", "  2", "  \"3)\"", "  4", "  6", "  echo %"]);
  });

  it("stops at the first error with command, exit code and output, and leaves no space", async () => {
    const fail = await script("fail.js", "for (let i = 0; i < 50; i++) console.log('line ' + i); console.error('\\x1b[31mbroken\\x1b[0m'); process.exitCode = 7");
    const never = await script("never.js", "require('fs').writeFileSync('never.txt', '')");
    await assert.rejects(prepare([fail, never]), (e) => {
      assert.ok(e instanceof WinSpaceError);
      assert.deepEqual([e.code, e.message], ["SETUP_FAILED", `The setup command "${fail}" failed with exit code 7.`]);
      const lines = e.details?.split("\n") ?? [];
      assert.deepEqual([lines.length, lines.includes("broken"), lines.includes("line 49"), lines.includes("line 0")], [30, true, true, false]);
      return true;
    });
    await assert.rejects(fs.access(path.join(project, "never.txt")));
    assert.deepEqual(await fs.readdir(path.join(root, "spaces")), []);
    await assert.rejects(prepare(["missing-program-x"]), code("SETUP_FAILED", /exit code (1|127|9009)\./));
  });

  it("does not wait for input", async () => {
    const { space } = await prepare([await script("ask.js", "process.stdin.on('end', () => console.log('no answer')).resume()")]);
    assert.ok(log.includes("  no answer"));
    await space.dispose();
  });

  it("a cancel ends the command with everything it started", async () => {
    const control = new AbortController();
    const long = await script("long.js", "const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); console.log('pid ' + c.pid + ' ' + process.pid); setInterval(() => {}, 1000)");
    const starting = assert.rejects(prepare([long, long], control.signal), /Cancelled/);
    const find = () => log.map((l) => /^ {2}pid (\d+) (\d+)$/.exec(l)).find((m) => m !== null);
    while (!find()) await new Promise((r) => setTimeout(r, 20));
    control.abort(new Error("Cancelled"));
    await starting;
    for (const pid of (find() ?? []).slice(1).map(Number)) {
      for (let i = 0; i < 100 && isRunning(pid); i++) await new Promise((r) => setTimeout(r, 50));
      assert.equal(isRunning(pid), false);
    }
    assert.deepEqual(await fs.readdir(path.join(root, "spaces")), []);
  });

  it("a command must be on one line", () => {
    const { problems } = parseConfig("version: 1\nname: x\nsetup:\n  - |\n    a\n    b\ntasks:\n  t: \"a\\nb\"\n");
    assert.deepEqual(problems.map((p) => [p.start.line, /one line/.test(p.message)]), [[3, true], [7, true]]);
    assert.deepEqual(parseConfig("version: 1\nname: x\nsetup:\n  - |\n    a b\n  - >\n    c\n    d\n").config?.setup, ["a b", "c d"]);
  });
});

it("splits output into lines, however it arrives", () => {
  const lines: string[] = [];
  const { write, end } = splitLines((l) => lines.push(l));
  for (const part of ["a\r", "\nb", "c\n\n", "10%\r", "20%\rdone\n\x1b[32mgreen", "\x1b[0m"]) write(part);
  end();
  assert.deepEqual(lines, ["a", "bc", "10%", "20%", "done", "green"]);
});

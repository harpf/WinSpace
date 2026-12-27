import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parseArguments, UsageError } from "../../src/cli/arguments.ts";
import { CANCELLED, FAILED, HELP, main, type Io } from "../../src/cli/main.ts";
import { requestEnd } from "../../src/core/inventory.ts";
import { toJUnit } from "../../src/core/junit.ts";
import { callScript } from "../../src/core/powershell.ts";
import { findProgram } from "../../src/core/processes.ts";
import { findTests } from "../../src/core/testFiles.ts";

const windows = process.platform === "win32";
let tmp: string, project: string, root: string;
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
  [project, root] = [path.join(tmp, "project"), path.join(tmp, "root")];
  await fs.mkdir(project);
  await fs.writeFile(path.join(project, "winspace.yaml"), "version: 1\nname: x\n");
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

async function call(args: string[], more: Partial<Io> = {}) {
  let [out, err] = ["", ""];
  const code = await main(args, {
    cwd: project, out: (t) => (out += t.toString()), err: (t) => (err += t.toString()), signal: new AbortController().signal,
    scripts: path.resolve(import.meta.dirname, "../../scripts"), self: path.resolve(import.meta.dirname, "../../src/cli/index.ts"), version: "1.2.3", readRules: () => Promise.resolve({}), ...more,
  });
  return { code, out, err };
}

describe("arguments of the command line", () => {
  it("leaves everything behind the script or program alone", () => {
    const run = parseArguments(["run", "--profile", "a", "Build.ps1", "--json", "-Name", "x", "--"]);
    assert.deepEqual([run.profile, run.json, run.rest], ["a", false, ["Build.ps1", "--json", "-Name", "x", "--"]]);
    assert.deepEqual(parseArguments(["exec", "--quiet", "--", "git", "--version"]).rest, ["git", "--version"]);
    assert.equal(parseArguments(["run", "-c", "Get-Date"]).text, "Get-Date");
    assert.deepEqual([parseArguments(["start"]).idle, parseArguments(["start", "--idle", "5"]).idle, parseArguments(["exec", "--space", "1-0123abcd", "a", "--space", "x"]).space], [30, 5, "1-0123abcd"]);
    assert.deepEqual([parseArguments(["exec", "--locked", "a", "--locked"]).locked, parseArguments(["test"]).locked], [true, false]);
    assert.deepEqual(parseArguments(["test", "--login", "https://a.example/?x=1=FEED", "--login=https://b.example=B_1"]).logins, [{ address: "https://a.example/?x=1", variable: "FEED" }, { address: "https://b.example", variable: "B_1" }]);
    const test = parseArguments(["test", "a", "--junit=x=y.xml", "b", "--allow-http", "h1", "--allow-http", "h2"]);
    assert.deepEqual([test.rest, test.junit, test.allowHttp], [["a", "b"], "x=y.xml", ["h1", "h2"]]);
  });

  it("refuses what it does not understand", () => {
    for (const args of [[], ["toString"], ["test", "--foo"], ["test", "--profile"], ["test", "--json=1"], ["check", "x"], ["check", "--locked"], ["run"], ["run", "-c", "a", "b.ps1"], ["exec"], ["exec", "--json", "a"], ["test", "--root", "a", "--root", "b"], ["test", "--login", "https://a.example"], ["test", "--login", "https://a.example=my:token"], ["check", "--login", "https://a.example=X"], ["end"], ["end", "x"], ["end", "1-0123abcd", "2"], ["list", "x"], ["list", "--project", "x"], ["start", "x"], ["start", "--idle", "0"], ["start", "--idle", "1.5"], ["start", "--idle", "1441"], ["run", "--space", "../x", "-c", "1"], ["exec", "--space", "1-0123abcd", "--profile", "a", "x"], ["run", "--space", "1-0123abcd", "--locked", "-c", "1"], ["test", "--space", "1-0123abcd"]]) {
      assert.throws(() => parseArguments(args), UsageError, args.join(" "));
    }
  });
});

describe("command line", () => {
  it("shows help and version, and keeps results apart from messages", async () => {
    assert.deepEqual(await call(["--help"]), { code: 0, out: HELP, err: "" });
    assert.equal((await call(["--version"])).out, "1.2.3\n");
    const wrong = await call(["test", "--foo"]);
    assert.deepEqual([wrong.code, wrong.out], [FAILED, ""]);
    assert.equal((await call(["check", "--profile", "../x"])).code, FAILED);
  });

  it("checks the configuration and the rules of the company", async () => {
    assert.deepEqual(await call(["check"]), { code: 0, out: "winspace.yaml is valid.\n", err: "" });
    await fs.writeFile(path.join(project, "winspace.yaml"), "version: 1\nname: x\nfoo: 1\n");
    const { code, out } = await call(["check", "--json"]);
    const result = JSON.parse(out) as { version: number; ok: boolean; problems: { line: number }[] };
    assert.deepEqual([code, result.version, result.ok, result.problems[0]?.line], [1, 1, false, 3]);
    const broken = await call(["check", "--json"], { readRules: () => Promise.reject(new Error("no rules")) });
    assert.equal(broken.code, FAILED);
  });

  it("explains missing tests and versions", async () => {
    assert.match((await call(["test", "--root", root])).err, /names no version of PowerShell/);
    await fs.writeFile(path.join(project, "winspace.yaml"), "version: 1\nname: x\ntools:\n  powershell: [\"5.1\"]\n");
    assert.match((await call(["test", "--root", root])).err, /TEST_RUN_FAILED: There are no \*\.Tests\.ps1 files/);
    assert.match((await call(["test", "--root", root, "gone"])).err, /gone does not exist/);
    assert.match((await call(["run", "--powershell", "7.6.11", "--root", root, "-c", "1"])).err, /7\.6\.11 is not listed in winspace\.yaml\. Listed: 5\.1/);
    const { out } = await call(["test", "--json", "--root", root]);
    assert.deepEqual((JSON.parse(out) as { error: { code: string } }).error.code, "TEST_RUN_FAILED");
  });

  it("takes logins only for named addresses and never shows them", async () => {
    const wrong = await call(["test", "--login", "https://a.example=me:s3cret"]);
    assert.match(wrong.err, /--login needs the form/);
    assert.doesNotMatch(wrong.err, /s3cret/);
    const login = (address: string, value?: string) => call(["exec", "--root", root, "--login", `${address}=FEED`, process.execPath, "-e", "process.exit(Object.values(process.env).some((v) => v.includes('s3cret')) ? 1 : 0)"], { env: value === undefined ? {} : { FEED: value } });
    assert.match((await login("https://a.example", "me:s3cret")).err, /REPOSITORY_LOGIN: winspace\.yaml names no repository with the address https:\/\/a\.example/);
    await fs.writeFile(path.join(project, "winspace.yaml"), "version: 1\nname: x\ntools:\n  powershell: [\"5.1\"]\npowershell:\n  repositories:\n    company: https://a.example\n");
    for (const value of [undefined, "", "s3cret", "me:"]) {
      const { code, err } = await login("https://a.example", value);
      assert.deepEqual([code, err.trim().replace(/ On the command line.*/, "")], [FAILED, "REPOSITORY_LOGIN: The environment variable FEED is missing or does not contain user:token."]);
    }
    if (windows) assert.equal((await login("https://a.example", "me:s3cret\n")).code, 0);
  });

  it("returns the code of the program and leaves no space behind", async () => {
    const node = [process.execPath, "-e"];
    assert.equal((await call(["exec", "--root", root, "--", ...node, "process.exit(process.env.WINSPACE ? 7 : 1)"])).code, 7);
    assert.match((await call(["exec", "--root", root, "missing-program"])).err, /TOOL_NOT_AVAILABLE: The program "missing-program" does not exist/);
    assert.deepEqual(await fs.readdir(path.join(root, "spaces")), []);
  });

  it("ends the program when cancelled or when another window asks for it", async () => {
    const wait = ["exec", "--root", root, "--", process.execPath, "-e", "setTimeout(() => {}, 60000)"];
    const space = async () => {
      for (;;) {
        const [name] = await fs.readdir(path.join(root, "spaces")).catch(() => []);
        if (name !== undefined) return name;
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    const control = new AbortController();
    const first = call(wait, { signal: control.signal });
    await space();
    setTimeout(() => control.abort(new Error("Cancelled")), 500);
    assert.equal((await first).code, CANCELLED);
    const second = call(wait);
    assert.equal(await requestEnd(root, await space()), true);
    const { code, err } = await second;
    assert.equal(code, FAILED);
    assert.match(err, /Another window has ended the space/);
    assert.deepEqual(await fs.readdir(path.join(root, "spaces")), []);
  });
});

describe("parts of the command line", () => {
  it("finds tests, but not in folders of tools", async () => {
    for (const f of ["b/B.tests.ps1", "A.Tests.ps1", "node_modules/x/C.Tests.ps1", "b/Tests.ps1"]) {
      await fs.mkdir(path.dirname(path.join(project, f)), { recursive: true });
      await fs.writeFile(path.join(project, f), "");
    }
    assert.deepEqual((await findTests(project)).map((f) => path.relative(project, f).replaceAll("\\", "/")), ["A.Tests.ps1", "b/B.tests.ps1"]);
  });

  it("does not take a program from the project by accident", async () => {
    const name = windows ? "tool.exe" : "tool";
    await fs.writeFile(path.join(project, name), "");
    const env = { Path: path.join(tmp, "bin"), PATHEXT: ".COM;.EXE" };
    assert.equal(await findProgram(env, "tool", project), undefined);
    assert.equal(await findProgram(env, `./${name}`, project), path.join(project, name));
    await fs.mkdir(env.Path);
    await fs.writeFile(path.join(env.Path, name), "");
    assert.equal((await findProgram({ ...env, PATH: env.Path }, "tool", project))?.toLowerCase(), path.join(env.Path, name).toLowerCase());
  });

  it("writes JUnit that stays valid with any message", () => {
    const file = path.join(project, "a", "A.Tests.ps1");
    const xml = toJUnit(project, [{ label: "PowerShell 5.1", tests: [
      { file, line: 1, name: "good \"one\" & <two>", result: "passed", milliseconds: 1500 },
      { file, line: 2, name: "bad", result: "failed", milliseconds: 1, message: "\u001b[31mred\u001b[0m \u0000 ä ]]>\nline 2" },
      { file, line: 3, name: "later", result: "skipped", milliseconds: 0 },
    ], errors: [{ file, message: "AfterAll" }] }]);
    assert.match(xml, /<testsuites tests="4" failures="2">/);
    assert.match(xml, /<testsuite name="PowerShell 5\.1: a\/A\.Tests\.ps1" tests="4" failures="1" errors="1" skipped="1" time="1\.501">/);
    assert.match(xml, /name="good &quot;one&quot; &amp; &lt;two&gt;" time="1\.500"\/>/);
    assert.match(xml, /<failure message="red \ufffd ä \]\]&gt;">red/);
  });

  it("passes arguments to scripts as -File does", { skip: !process.env.WINSPACE_PWSH && !windows }, async () => {
    const file = path.join(project, "it's.ps1");
    await fs.writeFile(file, "param([string] $Name, [switch] $Fast, [Parameter(ValueFromRemainingArguments)] $More)\n\"$Name|$Fast|$($More -join ',')\"\nexit 4\n");
    const text = callScript(file, ["-Name", "a 'b' \u2019; exit 9 $HOME \"c\"", "-Fast", "-1", "x"]);
    const request = path.join(tmp, "request.txt");
    await fs.writeFile(request, text);
    const pwsh = process.env.WINSPACE_PWSH ?? "pwsh";
    const { stdout, status } = spawnSync(pwsh, ["-NoProfile", "-NonInteractive", "-File", path.resolve(import.meta.dirname, "../../scripts/Invoke-InSpace.ps1"), "-WinSpaceRequest", request, "-Modules", path.join(tmp, "m"), "-SystemModules", path.join(path.dirname(pwsh), "Modules")], { encoding: "utf8" });
    assert.deepEqual([stdout.trim(), status], ["a 'b' \u2019; exit 9 $HOME \"c\"|True|-1,x", 4]);
  });
});

import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { findGit } from "../../src/core/git.ts";
import { HttpClient } from "../../src/core/http.ts";
import { newestGit, resolveGit } from "../../src/core/minGit.ts";
import { prepareSpace, type Prepared } from "../../src/core/prepare.ts";
import { runTask } from "../../src/core/tasks.ts";

const scripts = path.resolve(import.meta.dirname, "../../scripts");
const signal = new AbortController().signal;
const VERSION = "2.56.1.windows.2";

it("Git works in a space without Git on the computer, and only if it is listed", { skip: process.platform !== "win32" }, async () => {
  const tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "ws ä-")));
  const project = path.join(tmp, "project");
  const log: string[] = [];
  const prepare = (locked: boolean, profile = "") => prepareSpace({ project, profile, root: path.join(tmp, "root"), scripts, http: new HttpClient(), readRules: () => Promise.resolve({}), log: (t) => log.push(t), locked }, { signal, onStep: () => undefined });
  const run = async ({ space }: Prepared, command: string) => {
    let output = "";
    const code = await runTask(space, project, command, { signal, write: (t) => (output += t) });
    return { code, output: output.replaceAll("\r\n", "\n").trim() };
  };
  const PATH = process.env.PATH ?? "";
  try {
    await fs.mkdir(path.join(project, "sub"), { recursive: true });
    await fs.writeFile(path.join(project, "winspace.yaml"), `version: 1\nname: with-git\ntools:\n  git: "${VERSION}"\n`);
    await fs.writeFile(path.join(project, "winspace.plain.yaml"), "version: 1\ntools:\n  git:\n");
    // As on a computer without Git
    process.env.PATH = PATH.split(path.delimiter).filter((p) => !/\\git\\/i.test(p)).join(path.delimiter);
    assert.equal(await findGit(), undefined);
    const first = await prepare(false);
    try {
      const own = path.join(first.space.paths.tools, "git");
      assert.equal((await run(first, "git --version")).output, `git version ${VERSION}`);
      assert.equal((await run(first, "where git")).output.toLowerCase(), path.join(own, "cmd", "git.exe").toLowerCase());
      for (const name of ["find", "sort"]) assert.match((await run(first, `where ${name}`)).output, /^C:\\Windows\\/i);

      const settings = (await run(first, "git config --list --show-origin")).output;
      console.log(`::notice title=Git settings::${settings.replaceAll(first.space.paths.root, "SPACE").replaceAll("\n", "%0A").replaceAll("\t", " ")}`);
      // Git writes umlauts of the path in another way, but the name of the space is unique
      const files = [...settings.matchAll(/^file:"?([^	"]+)/gm)].map((m) => m[1] ?? "");
      assert.ok(files.length > 0);
      assert.deepEqual(files.filter((f) => !f.includes(`/spaces/${first.space.id}/tools/git/`)), []);

      assert.equal((await run(first, "git init -q -b main . && git add . ")).code, 0);
      console.log(`::notice title=Git LFS::${(await run(first, "git lfs version")).output.replaceAll("\n", "%0A")}`);
      const nobody = await run(first, "git commit -q -m first");
      console.log(`::notice title=Git without a name::${nobody.code} ${nobody.output.replaceAll("\n", "%0A")}`);
      assert.equal((await run(first, "git -c user.name=Jörg -c user.email=j@example.com commit -q --allow-empty -m Größe")).code, 0);
      assert.match((await run(first, "git log -1 --format=%an-%s")).output, /^Jörg-Größe$/);

      const clone = await run(first, "git clone -q --depth 1 https://github.com/harpf/WinSpace.git \"%TEMP%\\clone\"");
      assert.equal(clone.code, 0, clone.output);
      const refused = await run(first, "git ls-remote https://github.com/harpf/this-does-not-exist.git");
      assert.notEqual(refused.code, 0);
      console.log(`::notice title=Git without a login::${refused.output.replaceAll("\n", "%0A")}`);
      console.log(`::notice title=Git and ssh::${(await run(first, "git -c core.sshCommand= ls-remote ssh://git@localhost:1/x.git")).output.replaceAll("\n", "%0A")}`);
      console.log(`::notice title=Git lock::${(await fs.readFile(path.join(project, "winspace.lock"), "utf8")).replaceAll("\n", "%0A")}`);
    } finally {
      await first.space.dispose({ retries: 20, delayMs: 100 });
    }

    // "clean" asks the Git of the space, because the computer has none
    await fs.writeFile(path.join(project, "winspace.yaml"), `version: 1\nname: with-git\ntools:\n  git: "${VERSION}"\nclean: [out]\n`);
    await fs.writeFile(path.join(project, ".gitignore"), "out\n");
    await fs.mkdir(path.join(project, "out"));
    const second = await prepare(true);
    await second.space.dispose({ retries: 20, delayMs: 100 });
    assert.ok(!(await fs.readdir(project)).includes("out"));
    console.log(`::notice title=Git::${log.filter((l) => /: \d+\.\d s$/.test(l)).join(", ")}`);

    log.length = 0;
    process.env.PATH = PATH;
    const plain = await prepare(false, "plain");
    try {
      assert.notEqual((await run(plain, "where git")).code, 0);
      assert.deepEqual(await fs.readdir(plain.space.paths.tools), []);
      assert.ok(!log.some((l) => /Loading Git/.test(l)), log.join("\n"));
    } finally {
      await plain.space.dispose({ retries: 20, delayMs: 100 });
    }
  } catch (e) {
    console.log(log.join("\n"));
    throw e;
  } finally {
    process.env.PATH = PATH;
    await fs.rm(tmp, { recursive: true, force: true, maxRetries: 20 });
  }
});

it("GitHub names the newest Git and checksums of old and new releases", async () => {
  const http = new HttpClient();
  const [newest = ""] = await newestGit(http);
  assert.match(newest, /^\d+\.\d+\.\d+(\.windows\.\d+)?$/);
  console.log(`::notice title=Newest Git::${newest}`);
  for (const version of [newest, "2.47.1"]) assert.match((await resolveGit(version, http)).sha256 ?? "", /^[0-9a-f]{64}$/);
});

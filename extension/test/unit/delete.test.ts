import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { cleanFolders, deleteArchive, deleteLockDraft, deleteSpace, deleteUnfinishedDownloads, emptyTrash } from "../../src/core/delete.ts";
import { findGit, gitInfo, type GitInfo } from "../../src/core/git.ts";
import { kindOf } from "../../src/core/removeTree.ts";
import { code } from "./expect.ts";

const fast = { retries: 2, delayMs: 20 };
const windows = process.platform === "win32";
let tmp: string, root: string, project: string, outside: string;

const exists = async (...p: string[]) => (await kindOf(path.join(...p))) !== "missing";
/** A junction on Windows, which needs no admin rights. */
const link = (target: string, file: string) => fs.symlink(target, file, "junction");
async function fill(folder: string): Promise<void> {
  await fs.mkdir(path.join(folder, "a", "b"), { recursive: true });
  await fs.writeFile(path.join(folder, "a", "b", "file.txt"), "x");
  await fs.writeFile(path.join(folder, "read-only.txt"), "x");
  await fs.chmod(path.join(folder, "read-only.txt"), 0o444);
}

beforeEach(async () => {
  // Spaces and umlauts in the path on purpose
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "win space ä-")));
  [root, project, outside] = [path.join(tmp, "root"), path.join(tmp, "project"), path.join(tmp, "outside")];
  await fs.mkdir(path.join(root, "spaces"), { recursive: true });
  await fs.mkdir(project);
  await fill(outside);
});
afterEach(async () => {
  assert.ok(await exists(outside, "a", "b", "file.txt"), "a file outside was deleted");
  await fs.chmod(path.join(outside, "read-only.txt"), 0o666);
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 10 });
});

describe("deleteSpace", () => {
  const name = "123-0a1b2c3d";

  it("deletes the space and nothing beside it", async () => {
    await fill(path.join(root, "spaces", name));
    await fill(path.join(root, "spaces", "124-0a1b2c3d"));
    assert.equal(await deleteSpace(root, name, fast), true);
    assert.deepEqual(await fs.readdir(path.join(root, "spaces")), ["124-0a1b2c3d"]);
    assert.deepEqual(await fs.readdir(path.join(root, "trash")), []);
  });

  it("removes links without following them", async () => {
    const space = path.join(root, "spaces", name);
    await fill(space);
    await link(outside, path.join(space, "a", "link"));
    await link(path.join(tmp, "missing"), path.join(space, "broken"));
    assert.equal(await deleteSpace(root, name, fast), true);
    assert.equal(await exists(space), false);
  });

  it("removes a space that is itself a link, but not its target", async () => {
    await link(outside, path.join(root, "spaces", name));
    assert.equal(await deleteSpace(root, name, fast), true);
    assert.equal(await exists(root, "spaces", name), false);
  });

  it("refuses other names", async () => {
    for (const bad of ["", ".", "..", "x", "../spaces/123-0a1b2c3d", "123-0A1B2C3D", "123-0a1b2c3d.1", "123-0a1b2c3d\\..", " 123-0a1b2c3d"]) {
      await assert.rejects(deleteSpace(root, bad, fast), code("DELETE_REFUSED"), bad);
    }
  });

  it("refuses if \"spaces\" or \"trash\" is a link", async () => {
    await fill(path.join(root, "spaces", name));
    await link(outside, path.join(root, "trash"));
    await assert.rejects(deleteSpace(root, name, fast), code("DELETE_REFUSED", /link/));
    await assert.rejects(emptyTrash(root, fast), code("DELETE_REFUSED", /link/));
    await fs.rename(path.join(root, "spaces"), path.join(root, "old"));
    await link(path.join(root, "old"), path.join(root, "spaces"));
    await assert.rejects(deleteSpace(root, name, fast), code("DELETE_REFUSED", /link/));
    assert.ok(await exists(root, "old", name, "a", "b", "file.txt"));
  });

  it("accepts a missing space and a name already in the trash", async () => {
    assert.equal(await deleteSpace(root, name, fast), true);
    await fill(path.join(root, "spaces", name));
    await fill(path.join(root, "trash", name));
    assert.equal(await deleteSpace(root, name, fast), true);
    assert.deepEqual(await fs.readdir(path.join(root, "trash")), [name]);
  });

  it("reports a space in use and deletes it later", { skip: !windows && "only Windows locks the folder of a running process" }, async () => {
    const space = path.join(root, "spaces", name);
    await fill(space);
    const child = spawn(process.execPath, ["-e", "console.log(1); setTimeout(() => {}, 60000)"], { cwd: space });
    await new Promise((r) => child.stdout.once("data", r));
    await assert.rejects(deleteSpace(root, name, fast), code("SPACE_BUSY"));
    assert.ok(await exists(space, "a", "b", "file.txt"), "a busy space must stay complete");
    child.kill();
    await new Promise((r) => child.once("exit", r));
    assert.equal(await deleteSpace(root, name), true);
  });
});

describe("emptyTrash", () => {
  it("finishes interrupted deletions and keeps everything else", async () => {
    await fill(path.join(root, "trash", "1-00000000"));
    await fill(path.join(root, "trash", "1-00000000.2"));
    await fill(path.join(root, "trash", "mine"));
    assert.deepEqual(await emptyTrash(root, fast), { left: [] });
    assert.deepEqual(await fs.readdir(path.join(root, "trash")), ["mine"]);
  });
  it("accepts a missing trash", async () => assert.deepEqual(await emptyTrash(root, fast), { left: [] }));
});

describe("archives and drafts", () => {
  it("deletes only files with the expected names", async () => {
    await fs.mkdir(path.join(root, "archives"));
    for (const bad of ["x.zip", "..", "../spaces", "", `${"a".repeat(64)}.zip/..`]) await assert.rejects(deleteArchive(root, bad), code("DELETE_REFUSED"), bad);
    for (const bad of ["winspace.lock", "winspace.yaml", "../winspace.lock.00000000.tmp"]) await assert.rejects(deleteLockDraft(project, bad), code("DELETE_REFUSED"), bad);
  });
  it("removes downloads of ended processes only", async () => {
    const folder = path.join(root, "archives");
    await deleteUnfinishedDownloads(root); // folder does not exist yet
    await fs.mkdir(folder);
    // Process IDs of Windows are multiples of 4, so this one never exists there
    const keep = [`${process.pid}-00000000.part`, `${"a".repeat(64)}.zip`, "mine.part"];
    for (const name of [...keep, "99999999-00000000.part"]) await fs.writeFile(path.join(folder, name), "x");
    await deleteUnfinishedDownloads(root);
    assert.deepEqual((await fs.readdir(folder)).sort(), keep.sort());
  });
});

describe("cleanFolders", () => {
  let git: GitInfo;
  const run = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: project, stdio: "pipe" });
  const clean = (entries: string[], info: GitInfo | undefined = git) => cleanFolders(project, entries, info, fast);

  beforeEach(async () => {
    run("init", "-q");
    await fs.writeFile(path.join(project, ".gitignore"), "node_modules\n.venv/\nbuild\n[x]\n");
    const exe = await findGit();
    assert.ok(exe);
    git = gitInfo(exe, project);
  });

  it("removes ignored folders and skips missing ones", async () => {
    await fill(path.join(project, "node_modules"));
    await fill(path.join(project, "sub", ".venv"));
    await fill(path.join(project, "src"));
    assert.deepEqual(await clean(["node_modules", "sub\\.venv", "build"]), ["node_modules", "sub\\.venv"]);
    assert.deepEqual((await fs.readdir(project)).sort(), [".git", ".gitignore", "src", "sub"]);
  });

  it("removes links inside and at the entry, but not their targets", async () => {
    await fill(path.join(project, "node_modules"));
    await link(outside, path.join(project, "node_modules", "linked"));
    await link(outside, path.join(project, "build"));
    assert.deepEqual(await clean(["node_modules", "build"]), ["node_modules", "build"]);
    assert.equal(await exists(project, "build"), false);
  });

  it("refuses a folder behind a link", async () => {
    await fill(path.join(outside, "node_modules"));
    await link(outside, path.join(project, "sub"));
    await assert.rejects(clean(["sub/node_modules"]), code("CLEAN_REFUSED", /"sub" is a link/));
    assert.ok(await exists(outside, "node_modules", "a"));
  });

  it("deletes nothing if one entry is refused", async () => {
    await fill(path.join(project, "node_modules"));
    await fill(path.join(project, "src"));
    await assert.rejects(clean(["node_modules", "src"]), code("CLEAN_REFUSED", /does not ignore/));
    assert.ok(await exists(project, "node_modules", "a", "b", "file.txt"));
  });

  it("refuses tracked files, also in an ignored folder", async () => {
    await fill(path.join(project, "build"));
    run("add", "-f", "build/a/b/file.txt");
    await assert.rejects(clean(["build"]), code("CLEAN_REFUSED", /tracked/));
    // The same folder on Windows; elsewhere it does not exist
    if (windows) await assert.rejects(clean(["BUILD"]), code("CLEAN_REFUSED", /tracked/));
  });

  it("takes names literally", async () => {
    // As a pattern, [x] would mean the folder "x"
    await fill(path.join(project, "[x]"));
    await fill(path.join(project, "x"));
    await assert.rejects(clean(["[x]"]), code("CLEAN_REFUSED", /does not ignore/));
    await assert.doesNotReject(async () => assert.ok(await exists(project, "x", "a")));
  });

  it("refuses files and forbidden paths", async () => {
    await fs.writeFile(path.join(project, "build"), "x");
    await assert.rejects(clean(["build"]), code("CLEAN_REFUSED", /file, not a folder/));
    for (const bad of [".git", "..", ".", "../outside", outside]) await assert.rejects(clean([bad]), code("CLEAN_REFUSED"), bad);
    assert.ok(await exists(project, ".git", "HEAD"));
  });

  it("refuses without Git and outside of a repository", async () => {
    await fill(path.join(project, "node_modules"));
    await assert.rejects(cleanFolders(project, ["node_modules"], undefined, fast), code("CLEAN_REFUSED", /Git was not found/));
    await fs.rm(path.join(project, ".git"), { recursive: true, force: true, maxRetries: 10 });
    await assert.rejects(clean(["node_modules"]), code("CLEAN_REFUSED", /not a git repository/i));
    assert.ok(await exists(project, "node_modules", "a"));
  });

  it("does nothing without entries", async () => assert.deepEqual(await cleanFolders(project, [], undefined), []));

  it("ignores variables that point to another repository", async () => {
    await fill(path.join(project, "src"));
    process.env.GIT_DIR = path.join(tmp, "elsewhere");
    try {
      await assert.rejects(clean(["src"]), code("CLEAN_REFUSED", /does not ignore/));
    } finally {
      delete process.env.GIT_DIR;
    }
  });
});

describe("findGit", () => {
  it("does not search relative folders", async () => {
    assert.equal(await findGit({ PATH: [".", "bin", ""].join(path.delimiter) }), undefined);
  });
});

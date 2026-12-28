import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { unpack, type UnpackOptions } from "../../src/core/unpack.ts";
import { code } from "./expect.ts";
import { makeZip, type TestEntry } from "./zip.ts";

let tmp: string, target: string;
beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(tmpdir(), "win space ä-"));
  target = path.join(tmp, "out", "tool");
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 10 }));

async function run(entries: TestEntry[] | Buffer, options?: UnpackOptions) {
  const file = path.join(tmp, "a.zip");
  await fs.writeFile(file, Buffer.isBuffer(entries) ? entries : makeZip(entries));
  return unpack(file, target, options);
}
const list = async () => (await fs.readdir(target, { recursive: true, withFileTypes: true }))
  .filter((e) => e.isFile()).map((e) => path.relative(target, path.join(e.parentPath, e.name)).split(path.sep).join("/")).sort();

describe("unpack", () => {
  it("writes files, folders and umlauts", async () => {
    const big = "x".repeat(300_000);
    assert.deepEqual(await run([{ name: "a/" }, { name: "a/ä b.txt", content: "hallo" }, { name: "big.bin", content: big }, { name: "empty" }]), { files: 3 });
    assert.deepEqual(await list(), ["a/ä b.txt", "big.bin", "empty"]);
    assert.equal(await fs.readFile(path.join(target, "a", "ä b.txt"), "utf8"), "hallo");
    assert.equal(await fs.readFile(path.join(target, "big.bin"), "utf8"), big);
  });
  it("takes one folder, leaves out others and decodes names", async () => {
    await run([{ name: "node-v1/node.exe" }, { name: "node-v1/lib/a.js" }, { name: "node-v10/x" }, { name: "readme" }], { root: "node-v1/" });
    assert.deepEqual(await list(), ["lib/a.js", "node.exe"]);
    await fs.rm(target, { recursive: true });
    await run([{ name: "_rels/.rels" }, { name: "a%2Bb.ps1" }], { decodeNames: true, skip: (n) => n.startsWith("_rels/") });
    assert.deepEqual(await list(), ["a+b.ps1"]);
  });
  it("reads backslashes as folders", async () => {
    await run([{ name: "a\\b.txt" }]);
    assert.deepEqual(await list(), ["a/b.txt"]);
  });
  it("handles many files", async () => {
    await run(Array.from({ length: 500 }, (_, i) => ({ name: `d${i % 20}/f${i}`, content: String(i) })));
    assert.equal((await list()).length, 500);
  });

  it("refuses names that lead elsewhere and writes nothing", async () => {
    for (const name of ["../x", "a/../../x", "/x", "C:/x", "C:x", "\\\\server\\x", "a/..\\..\\x", "x:stream", "a./b", "nul\u0000", "a?"]) {
      await assert.rejects(run([{ name: "good" }, { name }]), code("ARCHIVE_INVALID"), name);
      await assert.rejects(fs.stat(target), { code: "ENOENT" }, name);
    }
    await assert.rejects(run([{ name: "a%2F..%2F..%2Fx" }], { decodeNames: true }), code("ARCHIVE_INVALID"));
    await assert.rejects(run([{ name: "%zz" }], { decodeNames: true }), code("ARCHIVE_INVALID"));
  });
  it("refuses links", () => assert.rejects(run([{ name: "l", content: "/etc", mode: 0o120777 }]), code("ARCHIVE_INVALID", /link/)));
  it("refuses names that Windows treats as equal", () => assert.rejects(run([{ name: "A/x" }, { name: "a/X" }]), code("ARCHIVE_INVALID", /twice/)));
  it("refuses too much content", () => assert.rejects(run([{ name: "x", content: "12345678901" }], { maxBytes: 10 }), code("ARCHIVE_INVALID", /larger/)));
  it("refuses a wrong size", () => assert.rejects(run([{ name: "x", content: "y".repeat(5000), fakeSize: 5 }]), code("ARCHIVE_INVALID")));
  it("refuses files that are not a complete ZIP", async () => {
    await assert.rejects(run(Buffer.from("<html>login</html>")), code("ARCHIVE_INVALID", /not a complete ZIP/));
    const whole = makeZip([{ name: "a", content: "b".repeat(100) }]);
    await assert.rejects(run(whole.subarray(0, whole.length - 30)), code("ARCHIVE_INVALID"));
    await assert.rejects(run([]), code("ARCHIVE_INVALID", /empty/));
    await assert.rejects(run([{ name: "a" }], { root: "b" }), code("ARCHIVE_INVALID", /no folder "b"/));
  });
  it("never writes into an existing folder", async () => {
    await fs.mkdir(target, { recursive: true });
    await assert.rejects(run([{ name: "a" }]), { code: "EEXIST" });
  });
  it("can be cancelled while it writes", async () => {
    const archive = makeZip(Array.from({ length: 40 }, (_, i) => ({ name: `f${i}`, content: randomBytes(150_000).toString("base64") })));
    // An error of the library would come from outside of any promise and fail the test
    for (let i = 0; i < 40; i++) {
      const [reason, control] = [new Error("cancelled"), new AbortController()];
      const unpacking = assert.rejects(run(archive, { signal: control.signal }), reason);
      while (!(await fs.readdir(target).catch(() => [])).length) await new Promise((r) => setImmediate(r));
      for (let j = 0; j < i; j++) await new Promise((r) => setImmediate(r));
      control.abort(reason);
      await unpacking;
      await fs.rm(target, { recursive: true, maxRetries: 10 });
    }
  });
  it("can be cancelled", async () => {
    const reason = new Error("cancelled");
    await assert.rejects(run([{ name: "a" }], { signal: AbortSignal.abort(reason) }), reason);
  });
});

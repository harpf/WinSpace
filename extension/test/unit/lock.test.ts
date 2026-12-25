import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { emptyLock, formatLock, LOCK_FILE, parseLock, readLock, writeLock, type Lock } from "../../src/core/lock.ts";
import { code } from "./expect.ts";

const sha256 = "a".repeat(64);
const lock: Lock = {
  tools: { python: { version: "3.12.7", url: "https://p", sha256 }, node: { version: "22.11.0", url: "https://n", sha256 } },
  powershellModules: {
    Pester: { version: "5.7.1", repository: "https://www.powershellgallery.com/api/v2", url: "https://m", sha256 },
    Common: { version: "1.4.0", path: "..\\Common", sha256 },
  },
};
let project: string;
beforeEach(async () => void (project = await fs.mkdtemp(path.join(tmpdir(), "ws-"))));
afterEach(() => fs.rm(project, { recursive: true, force: true, maxRetries: 10 }));

describe("lock file", () => {
  it("is sorted and reads back the same", () => {
    const text = formatLock(lock);
    assert.deepEqual(parseLock(text), lock);
    assert.ok(text.indexOf("\"node\"") < text.indexOf("\"python\"") && text.indexOf("Common") < text.indexOf("Pester"));
    assert.ok(text.endsWith("}\n"));
  });
  it("is empty if it does not exist", async () => assert.deepEqual(await readLock(project), emptyLock()));
  it("is written only if something changes", async () => {
    const file = path.join(project, LOCK_FILE);
    assert.equal(await writeLock(project, lock), true);
    assert.equal(await writeLock(project, lock), false);
    // Git can turn the line endings into those of Windows
    await fs.writeFile(file, `\ufeff${formatLock(lock)}`.slice(1).replace(/\n/g, "\r\n"));
    assert.equal(await writeLock(project, lock), false);
    assert.deepEqual(await readLock(project), lock);
    assert.equal(await writeLock(project, emptyLock()), true);
    assert.deepEqual(await fs.readdir(project), [LOCK_FILE]);
  });
  it("does not accept damaged content", () => {
    const bad: [string, RegExp][] = [
      ["", /JSON/], ["<<<<<<< HEAD\n", /JSON/], ["[]", /group/], ["{}", /format version/], ['{"version":2}', /newer WinSpace/],
      ['{"version":1,"tools":[]}', /"tools"/],
      ['{"version":1,"tools":{"node":{"version":"1"}}}', /no "sha256"/],
      [`{"version":1,"tools":{"node":{"version":"1","url":"u","sha256":"xyz"}}}`, /checksum of "node"/],
      [`{"version":1,"tools":{"node":{"version":"1","path":"p","sha256":"${sha256}"}}}`, /no "url"/],
      [`{"version":1,"powershellModules":{"A":{"version":1,"url":"u","sha256":"${sha256}"}}}`, /no "version"/],
    ];
    for (const [text, reason] of bad) assert.throws(() => parseLock(text), code("LOCK_INVALID", reason), text);
  });
});

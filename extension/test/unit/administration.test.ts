import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { moduleVersions, searchModules } from "../../src/core/gallery.ts";
import type { HttpClient } from "../../src/core/http.ts";
import { formatSize, onEndRequest, requestEnd, takeInventory } from "../../src/core/inventory.ts";
import { emptyLock, writeLock } from "../../src/core/lock.ts";
import { rememberProject } from "../../src/core/profiles.ts";
import { createSpace } from "../../src/core/space.ts";
import { findUpdates } from "../../src/core/updates.ts";
import { code } from "./expect.ts";

const entry = (id: string, version: string, more = "") => `<entry><title type="text">${id}</title><m:properties><d:Version>${version}</d:Version><d:Published m:type="Edm.DateTime">2026-01-01T00:00:00</d:Published><d:Tags>PSModule x</d:Tags>${more}</m:properties></entry>`;
const server = (answer: (url: string) => string | Error) => ({ publicAddress: (a: string) => a, getText: (url: string) => {
  const a = answer(url);
  return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
} }) as unknown as HttpClient;

describe("PowerShell Gallery", () => {
  it("finds modules, but no scripts", async () => {
    let asked = "";
    const found = await searchModules(server((url) => {
      asked = url;
      return `<feed>${entry("A", "1.2", "<d:Description>one\n &amp; two</d:Description><d:Authors>me</d:Authors><d:DownloadCount m:type=\"Edm.Int32\">5</d:DownloadCount>")}${entry("S", "1.0").replace("PSModule", "PSScript")}</feed>`;
    }), "it's & more");
    assert.deepEqual(found, [{ name: "A", version: "1.2", description: "one & two", authors: "me", downloads: 5 }]);
    assert.ok(asked.includes("searchTerm='it''s%20%26%20more'"), asked);
  });

  it("reads all pages and leaves out previews and withdrawn versions", async () => {
    const pages = [
      `${entry("A", "1.9.0")}${entry("A", "2.0.0-beta1")}<link rel="next" href="http://www.powershellgallery.com/api/v2/FindPackagesById?id='A'&amp;$skip=100" />`,
      `${entry("A", "1.10.0")}${entry("A", "3.0.0").replace("2026-", "1900-")}`,
    ];
    assert.deepEqual(await moduleVersions(server((url) => pages[url.includes("$skip=100") ? 1 : 0] ?? ""), "A"), ["1.10.0", "1.9.0"]);
    await assert.rejects(moduleVersions(server(() => '<link rel="next" href="https://evil.example/x" />'), "A"), code("DOWNLOAD_FAILED", /unexpected address/));
  });

  it("offers only the supported generation of Pester", async () => {
    assert.deepEqual(await moduleVersions(server(() => entry("Pester", "5.8.0") + entry("Pester", "6.3.0") + entry("Pester", "7.0.0")), "pester"), ["6.3.0"]);
  });

  it("compares versions and says what it does not know", async () => {
    const http = server((url) => (url.includes("pwsh") ? '{"ReleaseTag":"v7.6.50"}' : url.includes("'Gone'") ? new Error("offline") : entry("A", "2.0.0")));
    const own = [["A", "1.0.0"], ["B", "2.0.0"], ["C", "2.1.0"], ["D", "2.0"], ["Gone", "1.0"]].map(([name = "", version = ""]) => ({ kind: "module" as const, name, version }));
    const { updates, unknown } = await findUpdates(http, [{ kind: "powershell", name: "PowerShell", version: "7.6.0" }, ...own], () => undefined);
    assert.deepEqual(updates.map((u) => [u.name, u.newest, u.major]), [["PowerShell", "7.6.50", false], ["A", "2.0.0", true]]);
    assert.deepEqual(unknown, ["Gone"]);
  });
});

describe("inventory", () => {
  let tmp: string, root: string, project: string;
  beforeEach(async () => {
    tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "win space ä-")));
    [root, project] = [path.join(tmp, "root"), path.join(tmp, "my project")];
    await fs.mkdir(project);
  });
  afterEach(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const create = () => createSpace(root, { kind: "session", project, profile: "old", tools: [], env: {} });

  it("is empty at the beginning", async () => assert.deepEqual(await takeInventory(root), { spaces: [], archives: [], trash: 0 }));

  it("lists spaces of all windows and names the downloads", async () => {
    const space = await create();
    await fs.writeFile(path.join(space.paths.temp, "x"), Buffer.alloc(5000));
    // The parent process still runs; no process has the other number
    for (const pid of [process.ppid, 4194305]) await fs.mkdir(path.join(root, "spaces", `${pid}-00000000`));
    const sha256 = "a".repeat(64);
    await fs.mkdir(path.join(root, "archives"));
    for (const n of [`${sha256}.zip`, `${"b".repeat(64)}.zip`, "other.txt"]) await fs.writeFile(path.join(root, "archives", n), "1234");
    await fs.writeFile(path.join(project, "winspace.yaml"), "version: 1\nname: x\n");
    await writeLock(project, { ...emptyLock(), tools: { powershell: { version: "7.6.11", url: "https://x", sha256 } } });
    await rememberProject(root, { path: project, name: "x" });

    const { spaces, archives } = await takeInventory(root);
    const own = spaces.find((s) => s.id === space.id);
    assert.deepEqual([own?.owner, own?.kind, own?.project, own?.profile], ["own", "session", project, "old"]);
    assert.ok(own && own.size >= 5000 && own.size < 7000 && own.created);
    assert.deepEqual(spaces.filter((s) => s !== own).map((s) => s.owner).sort(), ["left", "other"]);
    assert.deepEqual(archives.map((a) => [a.title, a.size]), [["powershell 7.6.11", 4], [undefined, 4]]);
    await space.dispose();
  });

  it("another window ends a space on request", async () => {
    const space = await create();
    const stop = onEndRequest(space.paths.root, () => void space.dispose(), 20);
    assert.equal(await requestEnd(root, space.id, 5000), true);
    stop();
    assert.equal(space.disposed, true);
    assert.equal(await requestEnd(root, space.id, 50), true, "a space that is gone needs no answer");
  });

  it("notices that the other window does not react, and deletes nothing itself", async () => {
    const space = await create();
    onEndRequest(space.paths.root, () => assert.fail("was stopped"), 20)();
    assert.equal(await requestEnd(root, space.id, 300), false);
    await fs.access(space.paths.temp);
    await space.dispose();
    await assert.rejects(requestEnd(root, "../x"));
  });

  it("writes sizes for people", () => assert.deepEqual([0, 1, 5 * 1024 ** 2, 250 * 1024 ** 2, 3 * 1024 ** 3].map(formatSize), ["0 KB", "1 KB", "5.0 MB", "250 MB", "3.0 GB"]));
});

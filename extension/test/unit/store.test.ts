import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { loadLocked } from "../../src/core/lock.ts";
import { Store } from "../../src/core/store.ts";
import { code } from "./expect.ts";

const content = Buffer.from("archive content ".repeat(5000));
const sha = createHash("sha256").update(content).digest("hex");
let root: string, server: http.Server, base: string, store: Store, client: HttpClient;
let requests: string[];
/** Answers by path; a list is worked through request by request. */
let answers: Record<string, http.RequestListener | http.RequestListener[]>;

const ok: http.RequestListener = (_q, r) => r.setHeader("content-length", content.length).end(content);
const status = (n: number): http.RequestListener => (_q, r) => r.writeHead(n).end();
const redirect = (to: string): http.RequestListener => (_q, r) => r.writeHead(302, { location: to }).end();
/** Announces everything, sends a part and drops the connection. */
const broken: http.RequestListener = (_q, r) => {
  r.setHeader("content-length", content.length).write(content.subarray(0, 1000));
  setTimeout(() => r.destroy(), 20);
};
const archives = () => fs.readdir(path.join(root, "archives"));

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "win space ä-"));
  requests = [];
  answers = { "/a.zip": ok };
  server = http.createServer((q, r) => {
    const url = q.url ?? "";
    requests.push(url);
    const a = answers[url];
    const answer = Array.isArray(a) ? a.shift() : a;
    void (answer ?? status(404))(q, r);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = new HttpClient({ allowHttpFor: ["127.0.0.1"], idleTimeoutMs: 300 });
  store = new Store(root, client, [5, 5]);
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10 });
});

describe("Store", () => {
  it("downloads once and then uses the file on disk", async () => {
    const progress: number[] = [];
    const first = await store.get({ url: `${base}/a.zip` }, { onProgress: (n, size) => (assert.equal(size, content.length), progress.push(n)) });
    assert.deepEqual([first.sha256, first.downloaded, progress.at(-1)], [sha, true, content.length]);
    assert.deepEqual(await fs.readFile(first.file), content);
    const second = await store.get({ url: `${base}/other-address.zip`, sha256: sha.toUpperCase() });
    assert.deepEqual([second.file, second.downloaded], [first.file, false]);
    assert.deepEqual(requests, ["/a.zip"]);
  });

  it("refuses a changed download, keeps nothing and does not try again", async () => {
    await assert.rejects(store.get({ url: `${base}/a.zip`, sha256: "0".repeat(64) }), code("CHECKSUM_MISMATCH", /has changed/));
    assert.deepEqual([await archives(), requests.length], [[], 1]);
  });

  it("replaces a file that was damaged on disk", async () => {
    const { file } = await store.get({ url: `${base}/a.zip` });
    await fs.writeFile(file, "damaged");
    const again = await store.get({ url: `${base}/a.zip`, sha256: sha });
    assert.equal(again.downloaded, true);
    assert.deepEqual(await fs.readFile(file), content);
  });

  it("tries again after temporary problems", async () => {
    answers["/a.zip"] = [status(503), broken, ok];
    assert.equal((await store.get({ url: `${base}/a.zip`, sha256: sha })).sha256, sha);
    assert.equal(requests.length, 3);
    assert.deepEqual(await archives(), [`${sha}.zip`]);
  });

  it("gives up after three attempts", async () => {
    answers["/a.zip"] = broken;
    await assert.rejects(store.get({ url: `${base}/a.zip` }), code("DOWNLOAD_FAILED", /proxy/));
    assert.deepEqual([await archives(), requests.length], [[], 3]);
  });

  it("does not try again if the file does not exist", async () => {
    await assert.rejects(store.get({ url: `${base}/missing.zip` }), code("DOWNLOAD_FAILED", /HTTP 404/));
    assert.equal(requests.length, 1);
  });

  it("notices a server that stops answering", async () => {
    answers["/a.zip"] = () => undefined;
    await assert.rejects(store.get({ url: `${base}/a.zip` }), code("DOWNLOAD_FAILED", /no data/));
  });

  it("reports an unreachable server", async () => {
    await assert.rejects(store.get({ url: "http://127.0.0.1:1/a.zip" }), code("DOWNLOAD_FAILED", /could not be loaded/));
  });

  it("can be cancelled while loading and while waiting", async () => {
    answers["/a.zip"] = (_q, r) => void r.write("x");
    const loading = new AbortController();
    const reason = new Error("cancelled");
    setTimeout(() => loading.abort(reason), 50);
    await assert.rejects(store.get({ url: `${base}/a.zip` }, { signal: loading.signal }), (e) => e === reason || (e as Error).name === "AbortError");
    assert.deepEqual(await archives(), []);

    answers["/a.zip"] = status(503);
    const waiting = new AbortController();
    setTimeout(() => waiting.abort(reason), 50);
    await assert.rejects(new Store(root, client, [60_000]).get({ url: `${base}/a.zip` }, { signal: waiting.signal }), reason);
  });

  it("loads the same file only once at a time", async () => {
    const [a, b] = await Promise.all([store.get({ url: `${base}/a.zip` }), store.get({ url: `${base}/a.zip` })]);
    assert.equal(a.file, b.file);
    assert.equal(requests.length, 1);
  });

  it("copes with two windows that load the same file", async () => {
    const other = new Store(root, client, []);
    const results = await Promise.all([store.get({ url: `${base}/a.zip` }), other.get({ url: `${base}/a.zip` })]);
    assert.deepEqual(results.map((r) => r.sha256), [sha, sha]);
    assert.deepEqual(await archives(), [`${sha}.zip`]);
  });
});

describe("HttpClient", () => {
  it("follows redirects, also relative ones", async () => {
    answers["/start"] = redirect("/next");
    answers["/next"] = redirect(`${base}/a.zip`);
    assert.equal((await store.get({ url: `${base}/start` })).sha256, sha);
  });
  it("stops endless redirects", async () => {
    answers["/loop"] = redirect("/loop");
    await assert.rejects(client.getText(`${base}/loop`), code("DOWNLOAD_FAILED", /too often/));
  });
  it("needs HTTPS, also after a redirect", async () => {
    await assert.rejects(new HttpClient().getText(`${base}/a.zip`), code("DOWNLOAD_FAILED", /HTTPS/));
    assert.equal(requests.length, 0);
    answers["/start"] = redirect("http://example.com/a.zip");
    await assert.rejects(client.getText(`${base}/start`), code("DOWNLOAD_FAILED", /redirected from .*HTTPS/));
    await assert.rejects(client.getText("file:///etc/passwd"), code("DOWNLOAD_FAILED", /HTTPS/));
    await assert.rejects(client.getText("nonsense"), code("DOWNLOAD_FAILED", /not a web address/));
  });
  it("reads checksum files in UTF-8 and UTF-16", async () => {
    answers["/8"] = (_q, r) => r.end("\ufeffäb");
    answers["/16"] = (_q, r) => r.end(Buffer.from("\ufeffäb", "utf16le"));
    assert.deepEqual([await client.getText(`${base}/8`), await client.getText(`${base}/16`)], ["äb", "äb"]);
  });
});

describe("loadLocked", () => {
  const resolve = () => Promise.resolve({ url: `${base}/a.zip` });
  const never = () => Promise.reject(new Error("must not be asked"));

  it("creates an entry and then uses it without asking the source", async () => {
    const { entry } = await loadLocked(store, undefined, { version: "1.0.0" }, resolve);
    assert.deepEqual(entry, { version: "1.0.0", url: `${base}/a.zip`, sha256: sha });
    assert.deepEqual((await loadLocked(store, entry, { version: "1.0.0" }, never)).entry, entry);
    const locked = { locked: { file: "winspace.lock", name: "PowerShell" } };
    assert.deepEqual((await loadLocked(store, entry, { version: "1.0.0" }, never, locked)).entry, entry);
    await assert.rejects(loadLocked(store, entry, { version: "2.0.0" }, never, locked), code("LOCK_OUTDATED", /PowerShell 2\.0\.0 is needed, but the file names version 1\.0\.0\./));
  });
  it("asks again for another version or repository", async () => {
    const old = { version: "0.9.0", url: `${base}/old.zip`, sha256: "0".repeat(64) };
    assert.equal((await loadLocked(store, old, { version: "1.0.0" }, resolve)).entry.sha256, sha);
    const moved = { version: "1.0.0", repository: "https://a", url: `${base}/old.zip`, sha256: "0".repeat(64) };
    assert.equal((await loadLocked(store, moved, { version: "1.0.0", repository: "https://b" }, resolve)).entry.repository, "https://b");
  });
  it("stops if the content changed since the lock file was written", async () => {
    const old = { version: "1.0.0", url: `${base}/a.zip`, sha256: "0".repeat(64) };
    await assert.rejects(loadLocked(store, old, { version: "1.0.0" }, never), code("CHECKSUM_MISMATCH"));
  });
});

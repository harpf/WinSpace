import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HttpClient } from "../../src/core/http.ts";
import { resolvePython, supportedPythons } from "../../src/core/python.ts";
import { code } from "./expect.ts";

const sha256 = "a".repeat(64);
const base = "https://www.python.org/ftp/python";
const entry = (version: string, more: object = {}) => ({ id: `pythoncore-${version.split(".").slice(0, 2).join(".")}-64`, "sort-version": version, url: `${base}/${version}/python-${version}-amd64.zip`, hash: { sha256 }, ...more });
const lists: Record<string, object> = {
  [`${base}/index-windows.json`]: { versions: [entry("3.15.0a3"), { ...entry("3.14.3"), id: "pythoncore-3.14t-64" }, { ...entry("3.14.3"), id: "pythoncore-3.14-arm64" }, entry("3.14.3", { hash: { sha256: sha256.toUpperCase() } }), entry("3.13.9")], next: "index-windows-recent.json" },
  [`${base}/index-windows-recent.json`]: { versions: [entry("3.14.2"), entry("3.13.10"), entry("3.12.10"), entry("3.12.9", { hash: {} }), entry("3.12.8", { url: "https://elsewhere.example/x.zip" }), entry("3.11.9"), entry("3.10.11")] },
};
const client = (asked: string[] = []) => ({
  getText: (address: string) => {
    asked.push(address);
    return Promise.resolve(JSON.stringify(lists[address]));
  },
}) as unknown as HttpClient;

describe("Python", () => {
  it("takes the complete version for x64 and asks for older ones only if needed", async () => {
    const asked: string[] = [];
    assert.deepEqual(await resolvePython("3.14.3", client(asked)), { url: `${base}/3.14.3/python-3.14.3-amd64.zip`, sha256 });
    assert.equal(asked.length, 1);
    assert.equal((await resolvePython("3.12.10", client())).sha256, sha256);
  });

  it("names the newest version that exists for Windows", async () => {
    await assert.rejects(resolvePython("3.12.12", client()), code("VERSION_NOT_FOUND", /3\.12\.12 is not available.*newest one of this line is 3\.12\.10\./));
    await assert.rejects(resolvePython("3.99.0", client()), code("VERSION_NOT_FOUND", /python\.org\.$/));
    await assert.rejects(resolvePython("3.10.11", client()), code("VERSION_NOT_FOUND"));
  });

  it("refuses entries without checksum or with another address", async () => {
    await assert.rejects(resolvePython("3.12.9", client()), code("CHECKSUM_MISMATCH"));
    await assert.rejects(resolvePython("3.12.8", client()), code("DOWNLOAD_FAILED", /elsewhere/));
  });

  it("suggests the newest version of the newest lines", async () => {
    assert.deepEqual(await supportedPythons(client()), ["3.14.3", "3.13.10", "3.12.10"]);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NotFoundError, type HttpClient } from "../../src/core/http.ts";
import { WinSpaceError } from "../../src/core/errors.ts";
import { newestGit, resolveGit, withoutIncludes } from "../../src/core/minGit.ts";
import { code } from "./expect.ts";

const a = "a".repeat(64);
const b = "b".repeat(64);
const table = (file: string, sum: string) => `Text\r\n\r\nFilename | SHA-256\r\n-------- | -------\r\nMinGit-2.47.1-busybox-64-bit.zip | ${b}\r\n${file} | ${sum}\r\n`;
const releases: Record<string, object> = {
  "v2.47.1.windows.1": { body: table("MinGit-2.47.1-64-bit.zip", a.toUpperCase()), assets: [{ name: "MinGit-2.47.1-busybox-64-bit.zip" }, { name: "MinGit-2.47.1-64-bit.zip", digest: null }] },
  "v2.56.1.windows.2": { body: null, assets: [{ name: "MinGit-2.56.1.2-64-bit.zip", digest: `sha256:${a}` }] },
  "v2.50.0.windows.1": { body: table("MinGit-2.50.0-64-bit.zip", b), assets: [{ name: "MinGit-2.50.0-64-bit.zip", digest: `sha256:${a}` }] },
  "v2.50.1.windows.1": { body: "", assets: [{ name: "MinGit-2.50.1-64-bit.zip" }] },
  "v2.50.2.windows.1": { body: "", assets: [] },
};
const client = {
  getText: (address: string) => {
    if (address.endsWith("/latest")) return Promise.resolve(JSON.stringify({ tag_name: "v2.56.1.windows.2" }));
    const release = releases[address.split("/").at(-1) ?? ""];
    return release ? Promise.resolve(JSON.stringify(release)) : Promise.reject(new NotFoundError("DOWNLOAD_FAILED", "404"));
  },
} as unknown as HttpClient;
const base = "https://github.com/git-for-windows/git/releases/download";

describe("Git", () => {
  it("takes the checksum of GitHub or of the release notes", async () => {
    assert.deepEqual(await resolveGit("2.56.1.windows.2", client), { url: `${base}/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip`, sha256: a });
    const first = { url: `${base}/v2.47.1.windows.1/MinGit-2.47.1-64-bit.zip`, sha256: a };
    assert.deepEqual(await resolveGit("2.47.1", client), first);
    assert.deepEqual(await resolveGit("2.47.1.windows.1", client), first);
  });

  it("refuses contradicting and missing checksums", async () => {
    await assert.rejects(resolveGit("2.50.0", client), code("CHECKSUM_MISMATCH", /different/));
    await assert.rejects(resolveGit("2.50.1", client), code("CHECKSUM_MISMATCH", /no usable/));
  });

  it("explains missing versions and the limit of GitHub", async () => {
    await assert.rejects(resolveGit("2.50.2", client), code("VERSION_NOT_FOUND", /contains no/));
    await assert.rejects(resolveGit("9.0.0", client), code("VERSION_NOT_FOUND", /v9\.0\.0\.windows\.1/));
    const limited = { getText: () => Promise.reject(new WinSpaceError("DOWNLOAD_FAILED", "x answered with HTTP 403.")) } as unknown as HttpClient;
    await assert.rejects(resolveGit("2.47.1", limited), code("DOWNLOAD_FAILED", /60 questions/));
  });

  it("does not include settings of the computer", () => {
    assert.equal(withoutIncludes("[core]\r\n\ta = 1\r\n[include]\r\n\tpath = C:/x\r\n\tpath = C:/y\r\n[includeIf \"gitdir:x\"]\r\n\tpath = z\r\n[credential]\r\n\thelper = manager\r\n"), "[core]\r\n\ta = 1\r\n[credential]\r\n\thelper = manager\r\n");
  });

  it("suggests the newest version", async () => assert.deepEqual(await newestGit(client), ["2.56.1.windows.2"]));
});

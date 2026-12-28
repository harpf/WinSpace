import assert from "node:assert/strict";
import * as path from "node:path";
import { describe, it } from "node:test";
import { NotFoundError, type HttpClient } from "../../src/core/http.ts";
import { nodeSetup, resolveNode, supportedNodes } from "../../src/core/node.ts";
import type { SpacePaths } from "../../src/core/environment.ts";
import { code } from "./expect.ts";

const sum = "a".repeat(64);
const answering = (answer: string | Error, asked: string[] = []) => ({
  getText: (address: string) => {
    asked.push(address);
    return typeof answer === "string" ? Promise.resolve(answer) : Promise.reject(answer);
  },
}) as unknown as HttpClient;

describe("Node", () => {
  it("takes address and checksum from nodejs.org", async () => {
    const asked: string[] = [];
    const sums = `${"b".repeat(64)}  node-v24.1.0-win-x64.7z\n${sum.toUpperCase()}  node-v24.1.0-win-x64.zip\n${"c".repeat(64)}  win-x64/node.exe\n`;
    assert.deepEqual(await resolveNode("24.1.0", answering(sums, asked)), { url: "https://nodejs.org/dist/v24.1.0/node-v24.1.0-win-x64.zip", sha256: sum });
    assert.deepEqual(asked, ["https://nodejs.org/dist/v24.1.0/SHASUMS256.txt"]);
  });

  it("explains versions that do not exist, also only for Windows, and bad checksums", async () => {
    await assert.rejects(resolveNode("99.0.0", answering(new NotFoundError("DOWNLOAD_FAILED", "x"))), code("VERSION_NOT_FOUND", /99\.0\.0 does not exist/));
    await assert.rejects(resolveNode("4.0.0", answering(`${sum}  node-v4.0.0-linux-x64.tar.gz\n`)), code("VERSION_NOT_FOUND", /ZIP file for Windows/));
    await assert.rejects(resolveNode("24.1.0", answering("abc  node-v24.1.0-win-x64.zip\n")), code("CHECKSUM_MISMATCH"));
  });

  it("puts global packages of the space before the tool", () => {
    const { archive, environment } = nodeSetup("x.zip", "24.1.0");
    assert.equal(archive?.options?.root, "node-v24.1.0-win-x64");
    assert.deepEqual(environment("tools", { home: "home" } as SpacePaths).path, [path.join("home", "npm"), "tools"]);
  });

  it("suggests the newest version of the lines with long-term support", async () => {
    const entry = (version: string, lts: string | false, files = ["win-x64-zip"]) => ({ version, lts, files });
    const index = [entry("v27.1.0", false), entry("v26.9.0", "X"), entry("v26.10.0", "X"), entry("v26.11.0", "X", []), entry("v24.3.0", "Y"), entry("v22.1.0", "Z"), entry("v20.1.0", "W")];
    assert.deepEqual(await supportedNodes(answering(JSON.stringify(index))), ["26.10.0", "24.3.0", "22.1.0"]);
  });
});

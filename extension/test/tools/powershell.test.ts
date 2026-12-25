import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import { HttpClient } from "../../src/core/http.ts";
import { Store } from "../../src/core/store.ts";
import { unpack } from "../../src/core/unpack.ts";

/** Uses the real release on GitHub. */
it("loads, verifies and unpacks PowerShell 7", async () => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "ws-"));
  try {
    const base = "https://github.com/PowerShell/PowerShell/releases/download/v7.6.11";
    const name = "PowerShell-7.6.11-win-x64.zip";
    const client = new HttpClient();
    const sums = await client.getText(`${base}/hashes.sha256`);
    const sha256 = sums.split(/\r?\n/).map((l) => l.trim().split(/\s+\*?/)).find(([, file]) => file === name)?.[0];
    assert.ok(sha256, "checksum is missing in the release");

    const store = new Store(root, client);
    const time = async <T>(what: string, f: () => Promise<T>): Promise<T> => {
      const start = performance.now();
      const value = await f();
      console.log(`::notice title=${process.env.RUNNER_NAME ?? ""} ${process.env.ImageOS ?? ""}::${what}: ${Math.round(performance.now() - start)} ms`);
      return value;
    };
    const { file } = await time("download", () => store.get({ url: `${base}/${name}`, sha256 }));
    assert.equal((await time("check", () => store.get({ url: `${base}/${name}`, sha256 }))).downloaded, false);
    for (const i of [1, 2, 3]) {
      const { files } = await time(`unpack ${i}`, () => unpack(file, path.join(root, `pwsh${i}`)));
      assert.ok(files > 500);
    }
    if (process.platform === "win32") {
      const version = execFileSync(path.join(root, "pwsh3", "pwsh.exe"), ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"], { encoding: "utf8" });
      assert.equal(version.trim(), "7.6.11");
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10 });
  }
});

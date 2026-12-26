import assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { WinSpaceError } from "../../src/core/errors.ts";
import { HttpClient, LoginError } from "../../src/core/http.ts";
import { Logins, type Ask, type Login, type Question } from "../../src/core/logins.ts";
import { openRepository } from "../../src/core/repositories.ts";
import { startRepository, type Packages } from "../repositoryServer.ts";
import { code } from "./expect.ts";

const packages: Packages = { A: { "1.0.0": Buffer.from("x"), "1.1.0": Buffer.from("y") } };
const good: Login = { user: "me", token: "s3cret-tökén" };
const GOOD = `${good.user}:${good.token}`;

/** Remembers what was asked and stored. */
function setup(answers: (Login | undefined)[], stored: Record<string, Login> = {}) {
  const questions: Question[] = [];
  const ask: Ask = async (q) => {
    questions.push(q);
    await new Promise((r) => setTimeout(r, 20));
    return answers.shift();
  };
  const client = new HttpClient({ allowHttpFor: ["127.0.0.1"] });
  const vault = { get: (a: string) => Promise.resolve(stored[a]), store: (a: string, l: Login) => Promise.resolve(void (stored[a] = l)) };
  const logins = (client.logins = new Logins(vault, ask));
  return { client, questions, stored, logins, open: (address: string) => openRepository("company", address, { http: client, project: "" }) };
}

describe("logins for repositories", () => {
  for (const kind of ["v2", "v3"] as const) {
    it(`asks once for several requests and stores what works (${kind})`, async () => {
      const server = await startRepository(packages, GOOD);
      try {
        const { open, questions, stored, client } = setup([good]);
        const repository = open(server[kind]);
        const [versions, place] = await Promise.all([repository.versions("A"), repository.find("A", "1.0")]);
        assert.deepEqual([versions, place?.version], [["1.1.0", "1.0.0"], "1.0.0"]);
        const { body } = await repository.open(place?.url ?? "");
        body.resume();
        assert.deepEqual(questions, [{ name: "company", address: server[kind], rejected: false }]);
        assert.deepEqual(stored, { [server[kind]]: good });
        // Without the repository, the same client sends nothing
        await assert.rejects(client.getText(server.v3), code("REPOSITORY_LOGIN"));
      } finally {
        server.close();
      }
    });
  }

  it("asks again after a wrong login and stores only the right one", async () => {
    const server = await startRepository(packages, GOOD);
    try {
      const wrong = { user: "me", token: "old" };
      const { open, questions, stored } = setup([{ user: "me", token: "typo" }, good], { [server.v3]: wrong });
      assert.equal((await open(server.v3).versions("A")).length, 2);
      assert.deepEqual(questions.map((q) => q.rejected), [true, true]);
      assert.deepEqual(stored[server.v3], good);
    } finally {
      server.close();
    }
  });

  it("stops when the user cancels, without asking for every request", async () => {
    const server = await startRepository(packages, GOOD);
    try {
      const { open, questions, stored } = setup([undefined, good]);
      const repository = open(server.v3);
      const results = await Promise.allSettled([repository.versions("A"), repository.versions("B"), repository.find("A", "1.0")]);
      for (const r of results) assert.ok(r.status === "rejected" && code("REPOSITORY_LOGIN", /needs a login/)(r.reason));
      assert.deepEqual([questions.length, stored], [1, {}]);
      // The next start may ask again
      assert.equal((await repository.versions("A")).length, 2);
    } finally {
      server.close();
    }
  });

  it("stays with its address: no other repository, host or redirect gets it", async () => {
    const seen: (string | undefined)[] = [];
    const other = http.createServer((q, r) => {
      seen.push(q.headers.authorization);
      r.end(JSON.stringify({ versions: ["1.0.0"] }));
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    const otherAddress = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    const own: (string | undefined)[] = [];
    const redirecting = http.createServer((q, r) => {
      own.push(q.headers.authorization);
      if (q.headers.authorization === undefined) return r.writeHead(401).end();
      if (q.url === "/index.json") return r.end(JSON.stringify({ resources: [{ "@id": "/flat", "@type": "PackageBaseAddress/3.0.0" }] }).replace("/flat", `http://${q.headers.host ?? ""}/flat`));
      r.writeHead(302, { location: `${otherAddress}/x?signature=abc` }).end();
    });
    await new Promise<void>((resolve) => redirecting.listen(0, "127.0.0.1", resolve));
    const address = `http://127.0.0.1:${(redirecting.address() as AddressInfo).port}/index.json`;
    try {
      const { open } = setup([good]);
      assert.deepEqual(await open(address).versions("A"), ["1.0.0"]);
      assert.deepEqual([seen, own.length, own[0]], [[undefined], 3, undefined]);
      await open(`${otherAddress}/index.json`).versions("A").catch(() => undefined);
      assert.deepEqual(seen, [undefined, undefined]);
      // Signatures of redirects do not appear in messages
      other.close();
      other.closeAllConnections();
      await assert.rejects(open(address).versions("A"), (e: Error) => e instanceof WinSpaceError && e.message.includes(otherAddress) && !e.message.includes("signature"));
    } finally {
      other.close();
      redirecting.close();
    }
  });

  it("is never sent without encryption", async () => {
    const { client, questions, logins } = setup([good], { "http://feed.example/nuget": good });
    const sent: boolean[] = [];
    client.getText = (_a, _s, authorize) => {
      sent.push(authorize !== undefined);
      return Promise.reject(new LoginError("REPOSITORY_LOGIN", "x"));
    };
    await assert.rejects(openRepository("company", "http://feed.example/nuget", { http: client, project: "" }).versions("A"), code("REPOSITORY_LOGIN", /does not use HTTPS/));
    assert.deepEqual([sent, questions], [[false], []]);
    logins.forget("http://feed.example/nuget");
  });

  it("does not appear in messages", async () => {
    const server = await startRepository(packages, "someone:else");
    try {
      const { open } = setup([good, undefined]);
      const error = await open(server.v3).versions("A").then(() => undefined, (e: unknown) => e as Error);
      assert.ok(error);
      const all = JSON.stringify([error.message, error.stack, String(error.cause), (error.cause as Error).stack]);
      for (const secret of [good.token, Buffer.from(GOOD).toString("base64")]) assert.ok(!all.includes(secret));
      assert.match(error.message, /has refused the login.*Delete Stored Login/);
    } finally {
      server.close();
    }
  });
});

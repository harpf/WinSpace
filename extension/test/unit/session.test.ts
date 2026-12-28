import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { parseConfig, type Config } from "../../src/core/config.ts";
import { deleteAllArchives } from "../../src/core/delete.ts";
import { HttpClient } from "../../src/core/http.ts";
import { prepareSpace, unsupported, type Prepared } from "../../src/core/prepare.ts";
import { CancelledError, Session, type Prepare } from "../../src/core/session.ts";
import { createSpace } from "../../src/core/space.ts";
import { code } from "./expect.ts";

const yaml = "version: 1\nname: x\n";
const config = (text = yaml): Config => {
  const result = parseConfig(text);
  assert.ok(result.config, JSON.stringify(result.problems));
  return result.config;
};
let tmp: string, root: string, states: string[];
const spaces = () => fs.readdir(path.join(root, "spaces")).catch(() => []);
const session = (prepare: Prepare) => new Session(prepare, (s) => states.push(s.kind));
/** As a function, because assert.equal would narrow the type for all later lines. */
const is = (s: Session, kind: string) => assert.equal(s.state.kind, kind);
const real: Prepare = async ({ signal }): Promise<Prepared> => ({ profile: "", config: config(), shells: [], lock: { tools: {}, powershellModules: {} }, added: {}, space: await createSpace(root, { kind: "session", project: tmp, tools: [], env: {}, signal }) });
function signal(): { done: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const done = new Promise<void>((r) => (resolve = r));
  return { done, resolve };
}
/** Creates the space, then waits until the test continues or the signal ends it. */
function gated(): { prepare: Prepare; open: () => void; reached: Promise<void> } {
  const [gate, arrived] = [signal(), signal()];
  return {
    open: gate.resolve, reached: arrived.done,
    prepare: async (control) => {
      const prepared = await real(control);
      arrived.resolve();
      await gate.done;
      return prepared;
    },
  };
}

beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), "win space ä-")));
  [root, states] = [path.join(tmp, "root"), []];
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

describe("Session", () => {
  it("starts once, renews and ends", async () => {
    const s = session(real);
    const [a, b] = await Promise.all([s.start(), s.start()]);
    assert.equal(a, b);
    assert.equal(await s.start(), a);
    const c = await s.renew();
    assert.notEqual(c.space.id, a.space.id);
    assert.deepEqual(await spaces(), [c.space.id]);
    await s.stop();
    assert.deepEqual(await spaces(), []);
    assert.equal(s.prepared, undefined);
    assert.deepEqual(states, ["creating", "ready", "disposing", "creating", "ready", "disposing", "none"]);
  });

  it("never returns a space that is being ended", async () => {
    const s = session(real);
    const old = await s.start();
    const stopping = s.stop();
    assert.equal(s.prepared, undefined);
    const next = await s.start();
    await stopping;
    assert.notEqual(next.space.id, old.space.id);
    assert.equal(next.space.disposed, false);
    is(s, "ready");
    await s.stop();
  });

  it("cancels a start even if the last step ignores it", async () => {
    const { prepare, open, reached } = gated();
    const s = session(prepare);
    const starting = assert.rejects(s.start(), CancelledError);
    await reached;
    const stopping = s.stop();
    open();
    await Promise.all([starting, stopping]);
    is(s, "none");
    assert.deepEqual(await spaces(), []);
  });

  it("replaces a running start by a renewal", async () => {
    const { prepare, open, reached } = gated();
    let calls = 0;
    const s = session((c) => (calls++ === 0 ? prepare(c) : real(c)));
    const first = assert.rejects(s.start(), CancelledError);
    await reached;
    const second = s.renew();
    open();
    await first;
    const { space } = await second;
    assert.deepEqual(await spaces(), [space.id]);
    is(s, "ready");
    await s.stop();
  });

  it("reports a failure and can be started again", async () => {
    let calls = 0;
    const s = session((c) => (calls++ === 0 ? Promise.reject(new Error("broken")) : real(c)));
    await assert.rejects(s.start(), /broken/);
    const { state } = s;
    assert.ok(state.kind === "failed" && state.error.message === "broken");
    await s.start();
    is(s, "ready");
    await s.stop();
  });

  it("notices a changed configuration, also during the start", async () => {
    const { prepare, open, reached } = gated();
    const s = session(prepare);
    s.configChanged(config());
    const starting = s.start();
    await reached;
    s.configChanged(config(`${yaml}env:\n  A: b\n`));
    open();
    await starting;
    await new Promise((r) => setImmediate(r));
    is(s, "outdated");
    s.configChanged(config(`# only a comment\n${yaml}`));
    is(s, "ready");
    // Tasks are read when they start
    s.configChanged(config(`${yaml}tasks:\n  build: x\n`));
    is(s, "ready");
    s.configChanged(undefined);
    is(s, "outdated");
    await s.stop();
  });
});

describe("prepareSpace", () => {
  const prepare = (signal = new AbortController().signal, log: string[] = [], profile = "") =>
    prepareSpace({ project: tmp, profile, root, scripts: "", http: new HttpClient(), readRules: () => Promise.resolve({}), log: (t) => log.push(t) }, { signal, onStep: () => undefined });
  const write = (text: string) => fs.writeFile(path.join(tmp, "winspace.yaml"), text);

  it("creates a space from winspace.yaml and does not log values", async () => {
    await write(`${yaml}env:\n  TOKEN: top-secret\n`);
    const log: string[] = [];
    const { space } = await prepare(undefined, log);
    assert.equal(space.env.TOKEN, "top-secret");
    assert.doesNotMatch(log.join("\n"), /top-secret/);
    await space.dispose();
  });

  it("uses the differences of a profile", async () => {
    await write(`${yaml}env:\n  A: base\n  B: base\n`);
    await fs.writeFile(path.join(tmp, "winspace.test.yaml"), "version: 1\nenv:\n  A: profile\n");
    const { space, profile } = await prepare(undefined, [], "test");
    assert.deepEqual([profile, space.env.A, space.env.B], ["test", "profile", "base"]);
    await space.dispose();
    await fs.writeFile(path.join(tmp, "winspace.test.yaml"), "version: 1\nnope: 1\n");
    await assert.rejects(prepare(undefined, [], "test"), code("CONFIG_INVALID", /^winspace\.test\.yaml, line 2/));
  });

  it("explains missing and wrong files", async () => {
    await assert.rejects(prepare(), code("CONFIG_INVALID", /does not exist/));
    await write("version: 1\nname: x\nnope: 1\n");
    await assert.rejects(prepare(), code("CONFIG_INVALID", /line 3/));
    assert.deepEqual(await spaces(), []);
  });

  it("refuses settings that it would otherwise ignore", async () => {
    await write(`${yaml}tools:\n  git: "2.47.1"\n`);
    await assert.rejects(prepare(), code("NOT_SUPPORTED", /tools\.git/));
    assert.deepEqual(unsupported(config()), []);
    assert.deepEqual(unsupported(config(`${yaml}tools:\n  powershell: ["5.1"]\n  python: "3.13.1"\npowershell:\n  systemModules: [CimCmdlets]\n`)), ["tools.python"]);
  });

  it("does nothing after a cancel", async () => {
    await write(yaml);
    await assert.rejects(prepare(AbortSignal.abort(new CancelledError())), CancelledError);
    assert.deepEqual(await spaces(), []);
  });
});

it("deleteAllArchives deletes only archives", async () => {
  assert.deepEqual(await deleteAllArchives(root), { deleted: 0, left: 0 });
  await fs.mkdir(path.join(root, "archives"), { recursive: true });
  for (const name of [`${"a".repeat(64)}.zip`, "notes.txt"]) await fs.writeFile(path.join(root, "archives", name), "");
  assert.deepEqual(await deleteAllArchives(root), { deleted: 1, left: 0 });
  assert.deepEqual(await fs.readdir(path.join(root, "archives")), ["notes.txt"]);
});

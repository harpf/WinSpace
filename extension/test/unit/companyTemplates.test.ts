import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { CompanyTemplates } from "../../src/core/companyTemplates.ts";
import { parseRules, type Rules } from "../../src/core/rules.ts";
import { shareHint } from "../../src/core/shares.ts";
import { checkTemplates } from "../../src/core/systemCheck.ts";
import { code } from "./expect.ts";

let folder: string;
beforeEach(async () => (folder = await fs.mkdtemp(path.join(tmpdir(), "ws ä-"))));
afterEach(() => fs.rm(folder, { recursive: true, force: true }));

describe("templates of a company", () => {
  it("are listed and read, but other files are not", async () => {
    const templates = new CompanyTemplates({ current: { templateFolder: folder } });
    let changes = 0;
    templates.onChange(() => changes++);
    for (const name of ["web.yaml", "module.yaml", "notes.txt", "a b.yaml"]) await fs.writeFile(path.join(folder, name), `# ${name}`);
    await fs.mkdir(path.join(folder, "folder.yaml"));
    assert.deepEqual(await templates.refresh(), { folder, names: ["module", "web"] });
    await templates.refresh();
    assert.equal(changes, 1);
    assert.deepEqual(await templates.read("web"), { name: "web", text: "# web.yaml" });
    await assert.rejects(templates.read("gone"), code("TEMPLATE_UNAVAILABLE", /ENOENT/));
    await fs.writeFile(path.join(folder, "web.yaml"), "x".repeat(300 * 1024));
    await assert.rejects(templates.read("web"), code("TEMPLATE_UNAVAILABLE", /web\.yaml is too large for a template\.$/));
  });

  it("report a missing folder and follow a changed rule", async () => {
    const rules: { current: Rules } = { current: { templateFolder: path.join(folder, "missing") } };
    const templates = new CompanyTemplates(rules);
    const { names, problem } = await templates.refresh();
    assert.deepEqual(names, []);
    assert.match(problem ?? "", /^The templates of your company in .*missing cannot be read: ENOENT/);
    assert.equal(checkTemplates(templates.current)?.status, "warning");
    rules.current = { templateFolder: folder };
    assert.deepEqual(await templates.refresh(), { folder, names: [] });
    assert.deepEqual(checkTemplates(templates.current), { name: "Templates of the company", status: "ok", text: `0 in ${folder}` });
    rules.current = {};
    assert.deepEqual(await templates.refresh(), { names: [] });
    assert.equal(checkTemplates(templates.current), undefined);
    await assert.rejects(templates.read("x"), code("TEMPLATE_UNAVAILABLE", /offers no templates/));
  });

  // Opening a pipe waits for the other end, as a server does that does not answer
  it("never wait longer than the time limit and block nothing else", { skip: process.platform === "win32" }, async () => {
    const pipe = path.join(folder, "pipe.yaml");
    execFileSync("mkfifo", [pipe]);
    const templates = new CompanyTemplates({ current: { templateFolder: folder } }, 200);
    const start = performance.now();
    const slow = [...Array<undefined>(6)].map(() => assert.rejects(templates.read("pipe"), code("TEMPLATE_UNAVAILABLE", /no answer within 0\.2 seconds/)));
    await fs.readdir(folder); // needs one of the four threads
    assert.ok(performance.now() - start < 150);
    await Promise.all(slow);
    assert.match((await templates.refresh()).problem ?? "", /no answer/);
    await fs.writeFile(pipe, "late"); // the other end answers, and everything works again
    assert.deepEqual((await templates.refresh()).problem, undefined);
  });

  it("explain why a share cannot be read", () => {
    const blocked = Object.assign(new Error("x"), { code: "ERR_UNC_HOST_NOT_ALLOWED" });
    assert.match(shareHint("\\\\files.example\\it", blocked), /"files\.example".*security\.allowedUNCHosts/);
    assert.match(shareHint("//files/it", new Error("x")), /Remote-SSH/);
    assert.equal(shareHint("C:\\it", blocked), "");
  });

  it("need a complete path in the rule", () => {
    const read = (text: string) => parseRules([{ name: "TemplateFolder", kind: "String", data: [text] }]).templateFolder;
    for (const good of ["\\\\server\\templates", "\\\\server.example.com\\it\\win space", "D:\\templates"]) assert.equal(read(good), good);
    for (const bad of ["", "templates", "\\\\server", "https://a.example", "\\\\?\\C:\\x", "D:templates"]) assert.throws(() => read(bad), code("RULES_INVALID", /share/), bad);
  });
});

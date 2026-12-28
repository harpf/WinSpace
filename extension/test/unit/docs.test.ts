import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { RULE_NAMES } from "../../src/core/rules.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file: string) => readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
const list = (folder: string, end: string) => readdirSync(path.join(root, folder)).filter((f) => f.endsWith(end)).map((f) => `${folder}/${f}`);
const documents = ["README.md", "CHANGELOG.md", ...list("docs", ".md"), ...readdirSync(path.join(root, "examples")).map((e) => `examples/${e}/README.md`)];

/** Name that GitHub gives to the link of a heading. */
const anchor = (heading: string) => heading.replace(/[^\p{L}\p{N}_\- ]/gu, "").trim().toLowerCase().replaceAll(" ", "-");

describe("documentation", () => {
  it("has no links that lead nowhere", () => {
    const wrong: string[] = [];
    for (const document of documents) {
      for (const [, link = ""] of read(document).matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^https?:/.test(link)) continue;
        const [file = "", name] = link.split("#");
        const target = file === "" ? document : path.posix.join(path.posix.dirname(document), file);
        if (!existsSync(path.join(root, target))) wrong.push(`${document}: ${link}`);
        else if (name !== undefined && target.endsWith(".md")) {
          const names = [...read(target).matchAll(/^#+ (.*)$/gm)].map((m) => anchor(m[1] ?? ""));
          if (!names.includes(name)) wrong.push(`${document}: ${link}`);
        }
      }
    }
    assert.deepEqual(wrong, []);
  });

  it("explains every error code", () => {
    const codes = [...read("extension/src/core/errors.ts").matchAll(/^ {2}\| "([A-Z_]+)"/gm)].map((m) => m[1] ?? "");
    assert.ok(codes.length > 20);
    for (const document of ["docs/troubleshooting.md", "docs/technical-plan.md"]) {
      const text = read(document);
      assert.deepEqual(codes.filter((c) => !text.includes(`| \`${c}\` |`)), [], document);
    }
  });

  it("names every command and setting of the extension", () => {
    const { contributes, version } = JSON.parse(read("extension/package.json")) as { version: string; contributes: { commands: { title: string }[]; configuration: { properties: Record<string, unknown> } } };
    const text = read("docs/configuration.md").replace(/\s+/g, " ");
    assert.deepEqual([...contributes.commands.map((c) => c.title), ...Object.keys(contributes.configuration.properties)].filter((n) => !text.includes(n)), []);
    assert.ok(read("CHANGELOG.md").includes(`**${version}**`), "the changelog names this version");
  });

  it("names every rule for companies", () => {
    const text = read("docs/company-rules.md");
    assert.deepEqual(RULE_NAMES.filter((n) => !text.includes(`| \`${n}\` |`)), []);
  });

  it("names every source file", () => {
    const text = read("docs/development.md");
    const files = [...list("extension/src/core", ".ts"), ...list("extension/src/cli", ".ts"), ...list("extension/src/vscode", ".ts"), ...list("extension/scripts", ".ps1")];
    const missing = files.map((f) => path.posix.basename(f)).filter((f) => !f.endsWith(".d.ts") && !text.includes(`\`${f}\``));
    assert.deepEqual(missing, []);
  });
});

import assert from "node:assert/strict";
import { it } from "node:test";
import { readRules } from "../../src/core/rules.ts";
import { code } from "../unit/expect.ts";
import { canSetRules, withRules } from "../registry.ts";

it("rules are read from the registry", { skip: !canSetRules }, async () => {
  const times: number[] = [];
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    assert.deepEqual(await readRules(), {});
    times.push(Math.round(performance.now() - start));
  }
  console.log(`::notice title=reading rules::${times.join(", ")} ms`);
  const contactText = "Fragen: Jörg Müßig, \"IT\" <it@example.com> 日本 | & %PATH%";
  await withRules({ AllowedModules: ["Pester", "Company.*"], BlockedModules: "Old", MinimumPowerShell: "7.6.0", AllowModulesFromPath: "false", AllowedRepositories: ["PSGallery", "\\\\server\\modules"], GalleryMirror: "https://a.example/n/", ContactText: contactText }, async () => {
    assert.deepEqual(await readRules(), { allowedModules: ["Pester", "Company.*"], blockedModules: ["Old"], minimumPowerShell: "7.6.0", allowModulesFromPath: false, allowedRepositories: ["PSGallery", "\\\\server\\modules"], galleryMirror: "https://a.example/n", contactText });
  });
  await withRules({ Unknown: "x" }, () => assert.rejects(readRules(), code("RULES_INVALID", /Unknown/)));
  assert.deepEqual(await readRules(), {});
});

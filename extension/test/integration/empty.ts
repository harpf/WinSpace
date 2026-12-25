import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import type { Api } from "../../src/vscode/extension.ts";
import { until } from "./until.ts";

/** An empty folder becomes a module project whose tests pass. The window has an empty folder open. */
export async function runEmpty(folder: string): Promise<void> {
  const step = (text: string) => console.log(`ok ${text}`);
  const extension = vscode.extensions.getExtension<Api>("harpf.winspace");
  assert.ok(extension);
  const { projects, tests } = await extension.activate();
  assert.equal(projects.all.length, 0);

  // Accepts the first entry of the list and then the proposed name, as with the Enter key
  const file = path.join(folder, "winspace.yaml");
  let finished = false;
  const creating = Promise.resolve(vscode.commands.executeCommand("winspace.create")).then(() => (finished = true));
  for (const end = Date.now() + 90_000; !finished && Date.now() < end;) {
    // The list needs a moment until an entry is selected
    await new Promise((r) => setTimeout(r, 1500));
    if (!existsSync(file)) await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
  }
  assert.ok(finished, "the command did not end");
  await creating;
  assert.deepEqual((await fs.readdir(folder)).filter((n) => !n.endsWith(".lock")).sort(), ["NewModule", "tests", "winspace.yaml"]);
  assert.equal(path.basename(vscode.window.activeTextEditor?.document.uri.fsPath ?? ""), "winspace.yaml");
  step("an empty folder gets a module, a test and winspace.yaml");

  const project = await until("project is found", () => projects.all[0]);
  const session = project.session();
  await until("the space starts", () => ["ready", "failed"].includes(session.state.kind), 180_000);
  const { state } = session;
  if (process.platform !== "win32") {
    assert.ok(state.kind === "failed");
    return;
  }
  assert.ok(state.kind === "ready", state.kind === "failed" ? state.error.message : state.kind);

  await tests.refresh();
  const passed: string[] = [];
  const bad: string[] = [];
  const { controller } = tests;
  const create = controller.createTestRun.bind(controller);
  controller.createTestRun = (...args) => {
    const run = create(...args);
    for (const [name, list] of [["passed", passed], ["failed", bad], ["errored", bad], ["skipped", bad]] as const) {
      Object.defineProperty(run, name, { value: (item: vscode.TestItem, message: unknown) => list.push(`${item.label} ${JSON.stringify(message ?? "")}`) });
    }
    return run;
  };
  await tests.run(new vscode.TestRunRequest(), new vscode.CancellationTokenSource().token);
  assert.deepEqual(bad, []);
  assert.equal(passed.filter((p) => p.startsWith("Get-Greeting")).length, 6, passed.join("\n"));
  step("the space starts and all tests pass in both versions");

  const before = await fs.readFile(file, "utf8");
  await vscode.commands.executeCommand("winspace.create");
  assert.equal(await fs.readFile(file, "utf8"), before);
  step("an existing winspace.yaml stays as it is");
}

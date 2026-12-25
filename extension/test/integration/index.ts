import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import type { Api } from "../../src/vscode/extension.ts";
import { listProjects } from "../../src/core/profiles.ts";
import type { Browser, Entry } from "../../src/vscode/browser.ts";
import type { Project } from "../../src/vscode/projects.ts";
import type { TestExplorer } from "../../src/vscode/tests.ts";

async function until<T>(what: string, check: () => T | undefined | false, ms = 20_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const value = check();
    if (value) return value;
  }
  throw new Error(`Timeout: ${what}`);
}

/** Runs inside a real VS Code with test/integration/project open. */
export async function run(): Promise<void> {
  const step = (text: string) => console.log(`ok ${text}`);
  const extension = vscode.extensions.getExtension("harpf.winspace");
  assert.ok(extension, "extension is not installed");
  await until("start by itself, because the project has a winspace.yaml", () => extension.isActive);
  step("starts by itself");

  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  assert.ok(folder);
  const uri = vscode.Uri.file(path.join(folder, "winspace.yaml"));
  const document = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(document);
  const problems = () => vscode.languages.getDiagnostics(uri).filter((d) => d.source === "WinSpace");
  assert.deepEqual(problems(), []);
  step("valid file has no problems");

  const line = document.getText().split(/\r?\n/).findIndex((l) => l.startsWith("  powershell:"));
  await editor.edit((e) => e.insert(new vscode.Position(line, 0), "  python: 3.10\n"));
  const [problem] = await until("problem appears", () => problems().length > 0 && problems());
  assert.ok(problem);
  assert.equal(document.getText(problem.range), "3.10");
  assert.match(problem.message, /quotes/);
  step("problem appears at the right place while typing");

  await vscode.commands.executeCommand("undo");
  await until("problem disappears", () => problems().length === 0);
  step("problem disappears after the correction");

  const other = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(folder, "sub", "winspace.yaml")));
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(vscode.languages.getDiagnostics(other.uri).filter((d) => d.source === "WinSpace"), []);
  step("a file in a subfolder is ignored");

  await vscode.commands.executeCommand("winspace.showLog");
  step("log opens");

  const { projects, browser, tests } = extension.exports as Api;
  const project = await until("project is found", () => projects.all[0]);
  const session = project.session();
  await until("the first start ends", () => ["ready", "failed"].includes(session.state.kind), 180_000);
  const root = vscode.workspace.getConfiguration("winspace").get<string>("root") ?? "";
  await until("project is remembered", () => existsSync(path.join(root, "projects.json")));
  assert.deepEqual((await listProjects(root)).map((p) => p.name), ["integration"]);
  step("project is in the list of known projects");
  if (process.platform === "win32") {
    await spaces(project, uri, step);
    await pester(project, tests, step);
    await profiles(project, browser, step);
    await pesterOfProfile(project, tests, step);
  }
  else {
    // Without Windows PowerShell there is no space, but a clear message
    const { state } = session;
    assert.ok(state.kind === "failed");
    assert.match(state.error.message, /5\.1/);
    step("failure is reported");
  }
  console.log("ALL OK");
}

let answers = 0;

/** Runs a line in a new terminal of the space and returns what it wrote to the file $out. */
async function inTerminal(project: Project, choice: string, line: (out: string) => string, profile = ""): Promise<string> {
  const { prepared } = project.session(profile);
  assert.ok(prepared);
  const out = path.join(prepared.space.paths.temp, `answer-${++answers}.txt`);
  project.openTerminal(prepared, choice);
  const terminal = vscode.window.terminals.at(-1);
  assert.ok(terminal);
  terminal.sendText(line(out));
  let text = "";
  for (const end = Date.now() + 90_000; Date.now() < end && !text.includes("END"); await new Promise((r) => setTimeout(r, 200))) {
    text = await fs.readFile(out, "utf8").catch(() => "");
  }
  assert.match(text, /END/, `terminal ${choice} did not answer`);
  return text;
}

async function spaces(project: Project, uri: vscode.Uri, step: (text: string) => void): Promise<void> {
  const session = project.session();
  const { state } = session;
  assert.ok(state.kind === "ready", state.kind === "failed" ? state.error.message : state.kind);
  const is = (kind: string) => assert.equal(session.state.kind, kind);
  const first = session.prepared?.space;
  assert.ok(first);
  assert.match(await fs.readFile(path.join(project.folder.uri.fsPath, "winspace.lock"), "utf8"), /7\.6\.11[^]*Pester/);
  step("space starts by itself and writes winspace.lock");

  process.env.WINSPACE_TEST_LEAK = "leak";
  for (const version of ["5.1", "7.6.11"]) {
    const text = await inTerminal(project, version, (out) =>
      `[IO.File]::WriteAllText('${out}', ("$($PSVersionTable.PSVersion)|$env:WINSPACE_TEST_LEAK|$env:TERM_PROGRAM|$env:PSModulePath|$(prompt)|$([bool](Get-Module PSReadLine))|$PWD|$((Get-Module -ListAvailable Pester).Version -join ',')|END"))`);
    const [number, leak, , modules, prompt, readLine, cwd, pester] = text.split("|");
    assert.ok(number?.startsWith(version), text);
    assert.equal(leak, "");
    assert.ok(modules?.startsWith(`${first.paths.modules};`), text);
    assert.doesNotMatch(modules ?? "", /Program Files|Documents/i);
    assert.ok(prompt?.startsWith(`[Space PS ${version}] `), text);
    assert.equal(readLine, "True", text);
    assert.equal(cwd?.toLowerCase(), project.folder.uri.fsPath.toLowerCase());
    assert.equal(pester, "5.7.1"); // the runners have other versions installed
    step(`terminal with PowerShell ${version}`);
  }
  const cmd = await inTerminal(project, "cmd", (out) => `(echo %WINSPACE%& echo END)> "${out}"`);
  assert.equal(cmd.split(/\r?\n/)[0]?.trim(), first.paths.root);
  step("terminal with cmd");

  const text = await fs.readFile(uri.fsPath, "utf8");
  await fs.writeFile(uri.fsPath, `${text}env:\n  A: b\n`);
  await until("change is noticed", () => session.state.kind === "outdated");
  step("a change of winspace.yaml makes the space outdated");

  const start = performance.now();
  await vscode.commands.executeCommand("winspace.renew");
  console.log(`::notice title=${process.env.ImageOS ?? ""} renew::${Math.round(performance.now() - start)} ms`);
  const second = session.prepared?.space;
  assert.ok(second);
  assert.notEqual(second.id, first.id);
  assert.equal(second.env.A, "b");
  is("ready");
  await assert.rejects(fs.access(first.paths.root), "the old space still exists");
  const ours = () => vscode.window.terminals.filter((t) => t.name.startsWith("Space "));
  await until("terminals are open again", () => ours().length === 3);
  assert.ok(ours().every((t) => (t.creationOptions as vscode.TerminalOptions).env?.WINSPACE === second.paths.root));
  step("renew replaces space and terminals");

  await vscode.commands.executeCommand("winspace.stop");
  is("none");
  await until("terminals are closed", () => ours().length === 0);
  await assert.rejects(fs.access(second.paths.root), "the ended space still exists");
  step("end closes terminals and deletes the space");

  const cancelled = project.renew();
  await until("start is running", () => session.state.kind === "creating");
  await project.stop();
  await cancelled;
  is("none");
  assert.deepEqual(await fs.readdir(path.dirname(second.paths.root)), []);
  step("a running start can be cancelled");

  // Stays open, so that closing the window has something to clean up
  assert.ok(await project.use());
  await inTerminal(project, "5.1", (out) => `[IO.File]::WriteAllText('${out}', 'END')`);
  step("starts again on request");
}

const text = (value: unknown) => (typeof value === "string" ? value : "?");

async function entries(browser: Browser, parent?: Entry): Promise<[Entry, vscode.TreeItem][]> {
  const list = (await browser.profiles.getChildren(parent)) ?? [];
  return Promise.all(list.map(async (e): Promise<[Entry, vscode.TreeItem]> => [e, await browser.profiles.getTreeItem(e)]));
}

async function profiles(project: Project, browser: Browser, step: (text: string) => void): Promise<void> {
  const base = project.session("").prepared?.space;
  assert.ok(base);
  const file = project.file("old").fsPath;
  await fs.writeFile(file, "version: 1\ntools:\n  powershell: [\"5.1\"]\npowershell:\n  dependencies:\n    Pester: \"4.10.1\"\n");
  await until("profile is found", () => project.profiles.includes("old"));

  const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
  await editor.edit((e) => e.insert(new vscode.Position(1, 0), "name: x\n"));
  await until("problem in the profile", () => vscode.languages.getDiagnostics(editor.document.uri).some((d) => d.source === "WinSpace" && d.message.includes("\"name\"")));
  await vscode.commands.executeCommand("undo");
  step("profile is found and checked while typing");

  await project.switchTo("old");
  const old = project.session("old").prepared?.space;
  assert.ok(old);
  assert.equal(project.active, "old");
  assert.notEqual(old.id, base.id);
  assert.equal(base.disposed, false);
  const pester = (out: string) => `[IO.File]::WriteAllText('${out}', "$((Get-Module -ListAvailable Pester).Version -join ',')|$(prompt)|END")`;
  const [mine, prompt] = (await inTerminal(project, "5.1", pester, "old")).split("|");
  assert.equal(mine, "4.10.1");
  assert.match(prompt ?? "", /^\[Space old PS 5\.1\] /);
  assert.equal((await inTerminal(project, "5.1", pester)).split("|")[0], "5.7.1");
  step("two profiles run side by side with different versions of a module");

  const list = await entries(browser);
  assert.deepEqual(list.map(([, i]) => `${text(i.label)}: ${text(i.description)}`), ["default: ready", "old: active · ready"]);
  const inside = (await entries(browser, list[1]?.[0])).map(([, i]) => `${text(i.label)}: ${text(i.description)}`);
  assert.deepEqual(inside, ["PowerShell 5.1: ", "Pester: 4.10.1 · instead of 5.7.1", "A: variable", "PowerShell 7.6.11: not in this profile"]);
  step("the view shows profiles and their differences");

  const open = vscode.window.terminals.length;
  await project.switchTo("");
  assert.equal(vscode.window.terminals.length, open, "switching back must not open another terminal");
  await vscode.commands.executeCommand("winspace.stop", list[1]?.[0]);
  assert.equal(project.session("old").state.kind, "none");
  assert.equal(project.session("").state.kind, "ready");
  await assert.rejects(fs.access(old.paths.root), "the space of the profile still exists");
  await fs.access(base.paths.root);
  step("one profile ends, the other keeps running");

  assert.match(await fs.readFile(path.join(project.folder.uri.fsPath, "winspace.old.lock"), "utf8"), /4\.10\.1/);
  assert.doesNotMatch(await fs.readFile(path.join(project.folder.uri.fsPath, "winspace.lock"), "utf8"), /4\.10\.1/);
  step("each profile has its lock file");
}

/** Runs everything and returns "state name" for each result, as the Test Explorer gets it. */
async function results(explorer: TestExplorer, request?: vscode.TestRunRequest, token?: vscode.CancellationToken): Promise<{ found: string[]; messages: vscode.TestMessage[]; output: string }> {
  const found: string[] = [];
  const messages: vscode.TestMessage[] = [];
  let output = "";
  const { controller } = explorer;
  const create = controller.createTestRun.bind(controller);
  controller.createTestRun = (...args) => {
    const run = create(...args);
    const name = (item: vscode.TestItem) => `${item.parent?.parent ? "" : "file "}${item.label}`;
    for (const state of ["passed", "failed", "errored", "skipped"] as const) {
      const original = run[state].bind(run) as (item: vscode.TestItem, ...rest: unknown[]) => void;
      Object.defineProperty(run, state, { value: (item: vscode.TestItem, ...rest: unknown[]) => {
        found.push(`${state} ${name(item)}`);
        if (state === "failed" || state === "errored") messages.push(...[rest[0] as vscode.TestMessage].flat());
        original(item, ...rest);
      } });
    }
    const append = run.appendOutput.bind(run);
    Object.defineProperty(run, "appendOutput", { value: (text: string) => {
      output += text;
      append(text);
    } });
    return run;
  };
  try {
    await explorer.run(request ?? new vscode.TestRunRequest(), token ?? new vscode.CancellationTokenSource().token);
  } finally {
    controller.createTestRun = create;
  }
  return { found, messages, output };
}

const DEMO = ["failed Demo.fails", "file Demo.Tests.ps1", "passed Demo.leaves no trace", "passed Demo.uses the module of the space", "skipped Demo.is skipped"];

async function pester(project: Project, explorer: TestExplorer, step: (text: string) => void): Promise<void> {
  await explorer.refresh();
  const roots: vscode.TestItem[] = [];
  explorer.controller.items.forEach((i) => roots.push(i));
  assert.deepEqual(roots.map((r) => r.label), ["PowerShell 5.1", "PowerShell 7.6.11"]);
  assert.deepEqual(roots.map((r) => r.children.size), [1, 1]);

  const spacesFolder = path.dirname(project.session().prepared?.space.paths.root ?? "");
  const before = await fs.readdir(spacesFolder);
  // Twice: the second run must not find anything of the first one
  for (const round of [1, 2]) {
    const start = performance.now();
    const { found, messages, output } = await results(explorer);
    console.log(`::notice title=${process.env.ImageOS ?? ""} tests in both versions, run ${round}::${Math.round(performance.now() - start)} ms`);
    const single = found.filter((f) => !f.includes("file ")).sort();
    assert.deepEqual(single, [...DEMO.filter((d) => !d.startsWith("file")), ...DEMO.filter((d) => !d.startsWith("file"))].sort(), `${found.join("\n")}\n${output}`);
    assert.equal(messages.length, 2);
    for (const m of messages) {
      assert.match(text(m.message), /Expected 2, but got 1/);
      assert.equal(path.basename(m.location?.uri.fsPath ?? ""), "Demo.Tests.ps1");
      assert.equal((m.location?.range.start.line ?? 0) + 1, 17);
    }
    assert.deepEqual(await fs.readdir(spacesFolder), before, "a test space was left behind");
  }
  step("Pester tests run in 5.1 and 7, each in a fresh space");

  const one = roots[1];
  let test: vscode.TestItem | undefined;
  one?.children.forEach((f) => f.children.forEach((t) => (test ??= t)));
  assert.ok(test);
  const { output } = await results(explorer, new vscode.TestRunRequest([test]));
  assert.doesNotMatch(output, /PowerShell 5\.1/);
  step("a single test runs its file in one version");

  const source = new vscode.CancellationTokenSource();
  setTimeout(() => source.cancel(), 1500);
  const cancelled = await results(explorer, undefined, source.token);
  assert.deepEqual(new Set(cancelled.found), new Set(["skipped file Demo.Tests.ps1"]));
  assert.deepEqual(await fs.readdir(spacesFolder), before);
  assert.equal(project.session().state.kind, "ready");
  step("a test run can be cancelled");
}

async function pesterOfProfile(project: Project, explorer: TestExplorer, step: (text: string) => void): Promise<void> {
  await project.setActive("old");
  await explorer.refresh();
  const labels: string[] = [];
  explorer.controller.items.forEach((i) => labels.push(`${i.label} ${i.description ?? ""}`));
  assert.deepEqual(labels, ["PowerShell 5.1 old"]);
  const { found, messages, output } = await results(explorer);
  assert.deepEqual(found.filter((f) => !f.includes("file ")).sort(), DEMO.filter((d) => !d.startsWith("file")).sort(), `${found.join("\n")}\n${output}`);
  assert.equal((messages[0]?.location?.range.start.line ?? 0) + 1, 17);
  await project.setActive("");
  step("tests of a profile run with its Pester 4.10.1");
}

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import type { Api } from "../../src/vscode/extension.ts";
import { proposeFolderModule } from "../../src/core/folderModules.ts";
import { setEntry } from "../../src/core/edit.ts";
import { openRepository } from "../../src/core/repositories.ts";
import { HttpClient } from "../../src/core/http.ts";
import { listProjects } from "../../src/core/profiles.ts";
import type { FormEditor } from "../../src/vscode/form.ts";
import type { Browser, Entry } from "../../src/vscode/browser.ts";
import type { CheckResult } from "../../src/core/systemCheck.ts";
import { isRunning } from "../../src/core/delete.ts";
import { requestEnd } from "../../src/core/inventory.ts";
import { deleteProfile, duplicateProfile, renameProfile } from "../../src/vscode/files.ts";
import type { ModuleManager } from "../../src/vscode/modules.ts";
import type { Project } from "../../src/vscode/projects.ts";
import { TaskTerminal, type Tasks } from "../../src/vscode/tasks.ts";
import type { TestExplorer } from "../../src/vscode/tests.ts";
import { canSetRules, withRules } from "../registry.ts";
import { runEmpty } from "./empty.ts";
import { until } from "./until.ts";

/** Runs inside a real VS Code with test/integration/project open. */
export async function run(): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  assert.ok(folder);
  if (path.basename(folder) === "new-module") {
    await runEmpty(folder);
    return console.log("ALL OK");
  }
  const step = (text: string) => console.log(`ok ${text}`);
  const extension = vscode.extensions.getExtension("harpf.winspace");
  assert.ok(extension, "extension is not installed");
  await until("start by itself, because the project has a winspace.yaml", () => extension.isActive);
  step("starts by itself");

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

  await assist(document, step);
  await formAndText(document, (extension.exports as Api).form, step);
  const { projects, browser, tests, modules, logins } = extension.exports as Api;
  const address = "https://feed.example/v3/index.json";
  await logins.store(address, { user: "me", token: "tökén" });
  assert.deepEqual([await logins.get(address), logins.addresses], [{ user: "me", token: "tökén" }, [address]]);
  await logins.delete(address);
  assert.deepEqual([await logins.get(address), logins.addresses], [undefined, []]);
  step("logins are kept in the secret storage and can be deleted");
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
    await administration(project, browser, modules, step);
    await manage(project, browser, step);
    if (canSetRules) {
      await companyRules(project, uri, step);
      await companyTemplates(project, browser, root, step);
      await shares(project, modules, step);
    }
    await clean(project, step);
    await setup(project, step);
    await tasks(project, (extension.exports as Api).tasks, step);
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
    assert.equal(pester, "6.3.0"); // the runners have other versions installed
    step(`terminal with PowerShell ${version}`);
  }
  for (const [i, version] of ["5.1", "7.6.11"].entries()) {
    // The second one finds what the first one has loaded
    const added = await inTerminal(project, version, (out) => `Install-SpaceModule InvokeBuild; [IO.File]::WriteAllText('${out}', "$((Get-Module InvokeBuild).ModuleBase)|$(try { Install-Module Pester -Force } catch { $_ })|END")`);
    const [base, blocked] = added.split("|");
    assert.equal(base?.toLowerCase(), path.join(first.paths.modules, "InvokeBuild").toLowerCase(), added);
    assert.match(blocked ?? "", /Install-Module is blocked in a space.*Install-SpaceModule/s);
    assert.deepEqual(Object.keys(session.prepared?.added ?? {}), ["InvokeBuild"], `terminal ${i}`);
  }
  assert.doesNotMatch(await fs.readFile(path.join(project.folder.uri.fsPath, "winspace.lock"), "utf8"), /InvokeBuild/);
  step("Install-SpaceModule loads a module, Install-Module is blocked");
  const cmd = await inTerminal(project, "cmd", (out) => `(echo %WINSPACE%& echo END)> "${out}"`);
  assert.equal(cmd.split(/\r?\n/)[0]?.trim(), first.paths.root);
  step("terminal with cmd");

  // The inner PowerShell ends at once, so ping has lost its parent
  const detached: number[] = [];
  const detach = async (choice: string) => {
    const answer = await inTerminal(project, choice, (out) =>
      `$id = powershell.exe -NoProfile -Command '(Start-Process ping.exe -ArgumentList ''-n 900 127.0.0.1'' -WindowStyle Hidden -PassThru).Id'; [IO.File]::WriteAllText('${out}', "$id|END")`);
    const pid = Number(answer.split("|")[0]);
    assert.ok(pid > 0 && isRunning(pid), answer);
    detached.push(pid);
  };
  await detach("5.1");
  await detach("7.6.11");

  const text = await fs.readFile(uri.fsPath, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n"; // VS Code would unify mixed ones
  await fs.writeFile(uri.fsPath, `${text}env:${eol}  A: b${eol}`);
  await until("change is noticed", () => session.state.kind === "outdated");
  step("a change of winspace.yaml makes the space outdated");

  const start = performance.now();
  await vscode.commands.executeCommand("winspace.renew");
  console.log(`::notice title=${process.env.ImageOS ?? ""} renew::${Math.round(performance.now() - start)} ms`);
  const second = session.prepared?.space;
  assert.ok(second);
  assert.notEqual(second.id, first.id);
  assert.equal(second.env.A, "b");
  assert.deepEqual((await fs.readdir(second.paths.modules)), ["Pester"], "an added module reached the next space");
  is("ready");
  await assert.rejects(fs.access(first.paths.root), "the old space still exists");
  await until("programs that detached themselves have ended", () => !detached.some(isRunning));
  step("programs that detach themselves in a terminal end with the space");
  const ours = () => vscode.window.terminals.filter((t) => t.name.startsWith("Space "));
  await until("terminals are open again", () => ours().length === 7);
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
  await fs.writeFile(file, "version: 1\ntools:\n  powershell: [\"5.1\"]\npowershell:\n  dependencies:\n    Pester: \"6.2.0\"\n");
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
  assert.equal(mine, "6.2.0");
  assert.match(prompt ?? "", /^\[Space old PS 5\.1\] /);
  assert.equal((await inTerminal(project, "5.1", pester)).split("|")[0], "6.3.0");
  step("two profiles run side by side with different versions of a module");

  const list = await entries(browser);
  assert.deepEqual(list.map(([, i]) => `${text(i.label)}: ${text(i.description)}`), ["default: ready", "old: active · ready"]);
  const inside = (await entries(browser, list[1]?.[0])).map(([, i]) => `${text(i.label)}: ${text(i.description)}`);
  assert.deepEqual(inside, ["PowerShell 5.1: ", "Pester: 6.2.0 · instead of 6.3.0", "A: variable", "PowerShell 7.6.11: not in this profile"]);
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

  assert.match(await fs.readFile(path.join(project.folder.uri.fsPath, "winspace.old.lock"), "utf8"), /6\.2\.0/);
  // Entries of an old test matrix can still be there, the next complete start removes them
  const { powershellModules } = JSON.parse(await fs.readFile(path.join(project.folder.uri.fsPath, "winspace.lock"), "utf8")) as { powershellModules: Record<string, { version: string }> };
  assert.equal(powershellModules.Pester?.version, "6.3.0");
  step("each profile has its lock file");
}

/** Runs everything and returns "state name" for each result, as the Test Explorer gets it. */
async function results(explorer: TestExplorer, request?: vscode.TestRunRequest, token?: vscode.CancellationToken, coverage?: vscode.FileCoverage[]): Promise<{ found: string[]; messages: vscode.TestMessage[]; output: string }> {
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
    const add = run.addCoverage.bind(run);
    Object.defineProperty(run, "addCoverage", { value: (file: vscode.FileCoverage) => {
      coverage?.push(file);
      add(file);
    } });
    const append = run.appendOutput.bind(run);
    Object.defineProperty(run, "appendOutput", { value: (text: string) => {
      output += text;
      append(text);
    } });
    return run;
  };
  try {
    await explorer.run(request ?? new vscode.TestRunRequest(), token ?? new vscode.CancellationTokenSource().token, coverage !== undefined);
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
    assert.doesNotMatch(output, /do not belong to the space/);
  }
  step("Pester tests run in 5.1 and 7, each in a fresh space");

  const coverage: vscode.FileCoverage[] = [];
  const { output: covered } = await results(explorer, undefined, undefined, coverage);
  assert.deepEqual(coverage.map((c) => [path.basename(c.uri.fsPath), c.statementCoverage.covered, c.statementCoverage.total]), [["Demo.psm1", 1, 1]], covered);
  assert.equal(path.relative(path.join(project.folder.uri.fsPath, "Demo", "Demo.psm1"), coverage[0]?.uri.fsPath ?? ""), "");
  assert.deepEqual(await fs.readdir(spacesFolder), before);
  step("coverage of both versions belongs to the module of the project");

  const one = roots[1];
  let test: vscode.TestItem | undefined;
  one?.children.forEach((f) => f.children.forEach((t) => (test ??= t)));
  assert.ok(test);
  const { output } = await results(explorer, new vscode.TestRunRequest([test]));
  assert.doesNotMatch(output, /PowerShell 5\.1/);
  step("a single test runs its file in one version");

  const config = project.file("").fsPath;
  const before2 = await fs.readFile(config, "utf8");
  const document = await vscode.workspace.openTextDocument(config);
  const write = async (content: string) => {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), content);
    assert.ok(await vscode.workspace.applyEdit(edit));
    await document.save();
  };
  const labels = async () => {
    await explorer.refresh();
    const found: string[] = [];
    explorer.controller.items.forEach((i) => found.push(i.label));
    return found;
  };
  await write(setEntry(setEntry(document.getText(), ["powershell", "testMatrix", "powershell"], ["5.1"]), ["powershell", "testMatrix", "dependencies", "Pester"], ["6.2.0", "6.3.0"]));
  assert.deepEqual(await labels(), ["PowerShell 5.1, Pester 6.2.0", "PowerShell 5.1, Pester 6.3.0"]);
  const both = await results(explorer);
  assert.equal(both.found.filter((f) => f === "passed Demo.uses the module of the space").length, 2, both.output);
  for (const version of ["6.2.0", "6.3.0"]) assert.match(both.output, new RegExp(`Pester v${version.replaceAll(".", "\\.")}`));
  assert.equal(project.session().state.kind, "ready", "the space of the terminals must not become outdated");
  await write(before2);
  assert.deepEqual(await labels(), ["PowerShell 5.1", "PowerShell 7.6.11"]);
  step("each combination of the test matrix is an entry with its own space");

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
  step("tests of a profile run with its Pester 6.2.0");
}

async function administration(project: Project, browser: Browser, modules: ModuleManager, step: (text: string) => void): Promise<void> {
  const session = project.session("");
  const space = session.prepared?.space;
  assert.ok(space);
  const list = async (parent?: Entry) => Promise.all(((await browser.storage.getChildren(parent)) ?? []).map(async (e) => ({ entry: e, item: await browser.storage.getTreeItem(e) })));
  const [spacesGroup, downloads] = await list();
  const shown = await list(spacesGroup?.entry);
  assert.ok(shown.some(({ item }) => item.id === space.id && /this window · [\d.]+ MB/.test(text(item.description))), JSON.stringify(shown.map((s) => s.item)));
  assert.deepEqual((await list(downloads?.entry)).map(({ item }) => text(item.label)), ["powershell 7.6.11"]);
  step("the storage view shows spaces and downloads");

  const small = await fs.mkdtemp(path.join(path.dirname(path.dirname(path.dirname(space.paths.root))), "kept-"));
  await fs.writeFile(path.join(small, "winspace.yaml"), "version: 1\nname: kept\n");
  const cli = path.join(vscode.extensions.getExtension("harpf.winspace")?.extensionPath ?? "", "dist", "cli", "winspace.cjs");
  const { stdout } = await promisify(execFile)("node", [cli, "start", "--quiet", "--root", path.dirname(path.dirname(space.paths.root))], { cwd: small });
  const kept = (await list((await list())[0]?.entry)).find(({ item }) => item.id === stdout.trim());
  assert.match(text(kept?.item.description), /^command line · /);
  assert.equal(await requestEnd(path.dirname(path.dirname(space.paths.root)), stdout.trim()), true);
  step("a space of the command line is shown and can be ended");

  const file = project.file("").fsPath;
  const before = await fs.readFile(file, "utf8");
  await modules.set(project, "", "PowerShellGet", "2.2.5");
  assert.equal(await fs.readFile(file, "utf8"), before.replace(/( *Pester: "6.3.0")(\r?\n)/, '$1$2    PowerShellGet: "2.2.5"$2'));
  assert.equal(session.state.kind, "outdated");
  await assert.rejects(modules.set(project, "", "Pester", "5.8.0"), /only Pester 6/);
  await modules.remove(project, "", "powershellget");
  assert.equal(await fs.readFile(file, "utf8"), before);
  assert.equal(session.state.kind, "ready");
  step("modules are added and removed without other changes to the file");

  // Beside the project: the form in which modules under development usually lie
  const inner = path.join(path.dirname(path.dirname(file)), "Inner Module");
  const manifest = (version: string) => fs.writeFile(path.join(inner, "Inner.psd1"), `@{\n  ModuleVersion = '${version}'\n}`);
  await fs.mkdir(inner);
  try {
    await manifest("1.0.0");
    await modules.setFolder(project, "", await proposeFolderModule(path.dirname(file), inner));
    assert.equal(await fs.readFile(file, "utf8"), before.replace(/( *Pester: "6.3.0")(\r?\n)/, '$1$2    Inner: { version: "1.0.0", path: "../Inner Module" }$2'));
    await manifest("1.1.0");
    await modules.changeVersion(project, "", "inner");
    assert.match(await fs.readFile(file, "utf8"), /Inner: \{ version: "1\.1\.0", path: "\.\.\/Inner Module" \}/);
    await modules.remove(project, "", "Inner");
    assert.equal(await fs.readFile(file, "utf8"), before);
  } finally {
    await fs.rm(inner, { recursive: true, force: true });
  }
  step("a module from a folder is added, updated and removed");

  await modules.remove(project, "old", "Pester");
  assert.match(await fs.readFile(project.file("old").fsPath, "utf8"), /^    Pester:\s*$/m);
  assert.deepEqual((await project.config("old")).config?.powershell.dependencies, []);
  step("a profile marks a module as removed");

  // As from another window: only the file in the space tells it
  assert.equal(await requestEnd(path.dirname(path.dirname(space.paths.root)), space.id), true);
  await until("session ends", () => session.state.kind === "none");
  assert.equal(vscode.window.terminals.filter((t) => (t.creationOptions as vscode.TerminalOptions).env?.WINSPACE === space.paths.root).length, 0);
  step("a space ends on request of another window");
  assert.ok(await project.use(""));
}

async function manage(project: Project, browser: Browser, step: (text: string) => void): Promise<void> {
  const files = async () => (await fs.readdir(project.folder.uri.fsPath)).filter((n) => /^winspace\..+\.(yaml|lock)$/.test(n)).sort();
  const has = (...names: string[]) => until(`profiles ${names.join()}`, () => project.profiles.join() === ["", ...names].join());
  assert.deepEqual(await files(), ["winspace.old.lock", "winspace.old.yaml"]);
  await duplicateProfile(project, "old", "copy");
  await has("copy", "old");
  assert.deepEqual(await files(), ["winspace.copy.lock", "winspace.copy.yaml", "winspace.old.lock", "winspace.old.yaml"]);
  await assert.rejects(duplicateProfile(project, "old", "copy"), /already exists/);
  await assert.rejects(renameProfile(project, "old", "copy"), /already exists/);

  const space = (await project.use("copy"))?.space;
  assert.ok(space);
  await project.setActive("copy");
  await renameProfile(project, "copy", "new");
  await has("new", "old");
  assert.equal(project.active, "new");
  assert.equal(space.disposed, true);
  assert.deepEqual(await files(), ["winspace.new.lock", "winspace.new.yaml", "winspace.old.lock", "winspace.old.yaml"]);
  assert.deepEqual((await entries(browser)).map(([, i]) => i.contextValue), ["base-running", "profile-stopped", "profile-stopped"]);
  await deleteProfile(project, "new");
  await has("old");
  assert.equal(project.active, "");
  assert.deepEqual(await files(), ["winspace.old.lock", "winspace.old.yaml"]);
  step("profiles are duplicated, renamed and deleted with their lock files");

  const results = await vscode.commands.executeCommand<CheckResult[]>("winspace.checkSystem");
  console.log(`::notice title=${process.env.ImageOS ?? ""} system check::${results.map((r) => `${r.status} ${r.name}: ${r.text}`).join("; ")}`);
  assert.deepEqual(results.filter((r) => r.status === "error"), []);
  assert.deepEqual(results.map((r) => r.name), ["Windows", "Folder for spaces", "Rules of the company", "Creating a space", "Free disk space", "Windows PowerShell 5.1", "Language mode", "Execution policy", "PowerShell Gallery", "GitHub"]);
  await until("the result is shown", () => vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => t.label.includes("system check"))));
  step("the system check finds no problem here");
}

/** Suggestions as VS Code gets them. Only entries of the schema are needed, so it works without a network. */
async function assist(document: vscode.TextDocument, step: (text: string) => void): Promise<void> {
  const at = (needle: string) => document.positionAt(document.getText().indexOf(needle) + needle.length);
  const offered = async (position: vscode.Position) => {
    const list = await vscode.commands.executeCommand<vscode.CompletionList>("vscode.executeCompletionItemProvider", document.uri, position);
    return list.items.map((i) => (typeof i.label === "string" ? i.label : i.label.label));
  };
  const keys = await offered(new vscode.Position(document.getText().split("\n").findIndex((l) => l.startsWith("tools:")), 0));
  assert.ok(keys.includes("space") && keys.includes("env") && !keys.includes("powershell"), keys.join());
  assert.ok((await offered(at("  powershell: ["))).includes("5.1"));
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>("vscode.executeHoverProvider", document.uri, at("  modul"));
  assert.match(hovers.flatMap((h) => h.contents.map((c) => (typeof c === "string" ? c : c.value))).join(), /Module of this project/);
  step("suggestions and explanations in winspace.yaml");
}

/** Form and text show the same document. Nothing is saved, so that the space does not notice. */
async function formAndText(document: vscode.TextDocument, form: FormEditor, step: (text: string) => void): Promise<void> {
  const input = () => vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  const before = document.getText();
  assert.ok(input() instanceof vscode.TabInputText, "the text must stay the normal view");
  await vscode.commands.executeCommand("winspace.openForm");
  await until("the form opens", () => input() instanceof vscode.TabInputCustom);
  await until("the page of the form starts", () => form.started === 1);
  await form.apply(document, { op: "set", path: ["name"], value: "changed" });
  assert.equal(document.getText(), before.replace("name: integration", "name: changed"));
  assert.equal(document.isDirty, true);
  await assert.rejects(form.apply(document, { op: "set", path: ["name"], value: "a b" }));
  await form.apply(document, { op: "set", path: ["name"], value: "integration" });
  assert.equal(document.getText(), before);
  await vscode.commands.executeCommand("winspace.openText");
  await until("the text is back", () => input() instanceof vscode.TabInputText);
  await document.save();
  step("form and text change the same file");
}

/** The folder is reached through a share of this computer. */
async function companyTemplates(project: Project, browser: Browser, root: string, step: (text: string) => void): Promise<void> {
  const folder = path.join(path.dirname(root), "Company Templates");
  const share = folder.replace(/^([A-Za-z]):/, "\\\\localhost\\$1$$");
  const text = "# Made by IT\nversion: 1\ntools:\n  powershell: [\"5.1\"]\n";
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, "standard.yaml"), text);
  const run = (command: string, ...args: unknown[]) => vscode.commands.executeCommand(`winspace.${command}`, ...args);
  const shown = async () => ((await browser.templates.getChildren()) ?? []).filter((e) => e.kind === "problem" || (e.kind === "template" && e.company !== undefined));
  /** Confirms the name that the input box proposes. */
  const confirm = async (command: string, entry: Entry, file: string) => {
    const done = run(command, entry);
    await until(`${command} creates ${file}`, async () => {
      await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
      return existsSync(file);
    });
    await done;
  };
  await withRules({ TemplateFolder: share.replace("localhost", "127.0.0.1") }, async () => {
    await run("refreshTemplates");
    const [entry] = await shown();
    assert.ok(entry?.kind === "problem");
    assert.match(entry.text, /VS Code blocks servers.*"127\.0\.0\.1".*security\.allowedUNCHosts/);
    step("a server that VS Code does not allow is named with the solution");
  });
  await withRules({ TemplateFolder: share }, async () => {
    await run("refreshTemplates");
    const [entry, more] = await shown();
    assert.ok(entry && !more);
    const item = await browser.templates.getTreeItem(entry);
    assert.deepEqual([item.label, item.contextValue, item.tooltip], ["standard", "company-template", path.join(share, "standard.yaml")]);

    await run("viewTemplate", entry);
    const document = vscode.window.activeTextEditor?.document;
    assert.deepEqual([document?.uri.scheme, document?.languageId === "yaml", document?.getText().replaceAll("\r\n", "\n")], ["winspace-company", true, text]);
    await vscode.commands.executeCommand("type", { text: "x" });
    assert.equal(document?.getText().replaceAll("\r\n", "\n"), text, "the template must not be editable");
    for (const command of ["editTemplate", "rename", "delete"]) await run(command, entry);
    assert.deepEqual(await fs.readdir(folder), ["standard.yaml"]);

    const [profile, own] = [project.file("standard").fsPath, path.join(root, "templates", "standard.yaml")];
    await confirm("useTemplate", entry, profile);
    await until("the profile exists", () => project.profiles.includes("standard"));
    assert.deepEqual((await project.config("standard")).config?.tools.powershell, ["5.1"]);
    assert.match(await fs.readFile(profile, "utf8"), /# Made by IT/);
    await confirm("duplicate", entry, own);
    assert.equal(await fs.readFile(own, "utf8"), text);
    await fs.rm(profile);
    await fs.rm(own);
    step("templates of a company can be viewed, used and copied, but not changed");

    await fs.rename(folder, `${folder} 2`);
    await run("refreshTemplates");
    assert.deepEqual((await shown()).map((e) => e.kind), ["problem"]);
    await project.renew("");
    assert.equal(project.session("").state.kind, "ready");
    step("a missing folder with templates is shown and stops no space");
  });
  await run("refreshTemplates");
  assert.deepEqual(await shown(), []);
}

/** VS Code has its own protection for shares, so tests in Node alone do not suffice. */
async function shares(project: Project, modules: ModuleManager, step: (text: string) => void): Promise<void> {
  const file = project.file("").fsPath;
  const before = await fs.readFile(file, "utf8");
  const folder = path.join(path.dirname(path.dirname(file)), "Shared");
  const share = folder.replace(/^([A-Za-z]):/, "\\\\localhost\\$1$$");
  await fs.mkdir(folder);
  try {
    await fs.writeFile(path.join(folder, "Shared.psd1"), "@{\n  ModuleVersion = '1.0.0'\n}");
    await modules.setFolder(project, "", await proposeFolderModule(path.dirname(file), share));
    await project.renew("");
    const { state } = project.session("");
    assert.ok(state.kind === "ready", state.kind === "failed" ? state.error.message : state.kind);
    const lock = JSON.parse(await fs.readFile(path.join(path.dirname(file), "winspace.lock"), "utf8")) as { powershellModules: Record<string, { path?: string }> };
    assert.equal(lock.powershellModules.Shared?.path, share);
    await fs.writeFile(path.join(folder, "Some.1.0.0.nupkg"), "");
    const versions = (address: string) => openRepository("company", address, { http: new HttpClient(), project: path.dirname(file) }).versions("Some");
    assert.deepEqual(await versions(share), ["1.0.0"]);
    for (const blocked of [versions(share.replace("localhost", "127.0.0.1")), proposeFolderModule(path.dirname(file), share.replace("localhost", "127.0.0.1"))]) await assert.rejects(blocked, /security\.allowedUNCHosts/);
  } finally {
    await modules.remove(project, "", "Shared");
    await fs.rm(folder, { recursive: true, force: true });
  }
  assert.equal(await fs.readFile(file, "utf8"), before);
  step("modules and repositories on a share work in VS Code if the server is allowed");
}

async function companyRules(project: Project, uri: vscode.Uri, step: (text: string) => void): Promise<void> {
  const session = project.session("");
  const old = session.prepared?.space;
  assert.ok(old);
  const problems = () => vscode.languages.getDiagnostics(uri).filter((d) => d.source === "WinSpace").map((d) => d.message);
  await vscode.window.showTextDocument(uri);
  await withRules({ BlockedModules: ["Pester"], ContactText: "Questions: it@example.com" }, async () => {
    await project.renew("");
    const { state } = session;
    assert.ok(state.kind === "failed", state.kind);
    assert.equal(state.error.message, "Pester is blocked by a rule of your company. Questions: it@example.com");
    await assert.rejects(fs.access(old.paths.root), "the old space must be gone");
    await until("the editor marks the module", () => problems().some((m) => m.includes("blocked by a rule")));
  });
  await project.renew("");
  assert.equal(session.state.kind, "ready");
  await until("the mark is gone", () => problems().length === 0);
  step("rules of a company stop a start and are marked in the editor");
}

async function clean(project: Project, step: (text: string) => void): Promise<void> {
  const folder = project.folder.uri.fsPath;
  const modules = path.join(folder, "node_modules");
  const [config, beside, ignore] = [project.file("").fsPath, project.file("beside").fsPath, path.join(folder, ".gitignore")];
  const before = await fs.readFile(config, "utf8");
  const fill = async () => {
    await fs.mkdir(path.join(modules, "a"), { recursive: true });
    await fs.writeFile(path.join(modules, "a", "index.js"), "x");
  };
  await project.stopAll();
  try {
    await promisify(execFile)("git", ["init", "-q"], { cwd: folder });
    await fs.writeFile(ignore, "node_modules/\n");
    await fs.writeFile(beside, "version: 1\nclean: []\n");
    await fs.writeFile(config, setEntry(before, ["clean"], ["node_modules"]));
    await until("profile without clean", () => project.profiles.includes("beside"));
    // Its own old space does not count, so renewing works again and again
    for (let i = 0; i < 2; i++) {
      await fill();
      await project.renew("");
      assert.equal(project.session("").state.kind, "ready");
      assert.ok(!existsSync(modules));
    }
    await fill();
    await project.renew("beside");
    assert.equal(project.session("beside").state.kind, "ready");
    await project.renew("");
    const { state } = project.session("");
    assert.ok(state.kind === "failed", state.kind);
    assert.match(state.error.message, /cannot be cleaned, because another space works in this project: profile "beside"/);
    assert.ok(existsSync(modules), "the other space may use it");
    await project.stop("beside");
    await project.renew("");
    assert.equal(project.session("").state.kind, "ready");
    assert.ok(!existsSync(modules));
  } finally {
    await project.stopAll();
    await fs.rm(beside, { force: true });
    await fs.writeFile(config, before);
    await fs.rm(ignore, { force: true });
    await fs.rm(path.join(folder, ".git"), { recursive: true, force: true, maxRetries: 20 });
  }
  await until("profile is gone", () => !project.profiles.includes("beside"));
  await project.renew("");
  assert.equal(project.session("").state.kind, "ready");
  step("folders under clean are removed at each start, but not from another space");
}

async function setup(project: Project, step: (text: string) => void): Promise<void> {
  const folder = project.folder.uri.fsPath;
  const [config, made] = [project.file("").fsPath, path.join(folder, "made by setup.txt")];
  const before = await fs.readFile(config, "utf8");
  const session = project.session("");
  const now = () => session.state;
  try {
    await fs.writeFile(config, setEntry(before, ["setup"], ["echo Grüße>\"made by setup.txt\"", "powershell -NoProfile -Command \"[IO.File]::AppendAllText('made by setup.txt', $env:WINSPACE)\""]));
    await project.renew("");
    assert.equal(now().kind, "ready");
    assert.equal(await fs.readFile(made, "utf8"), `Grüße\r\n${session.prepared?.space.paths.root ?? ""}`);

    await fs.writeFile(config, setEntry(before, ["setup"], ["exit 4"]));
    await project.renew("");
    const state = now();
    assert.ok(state.kind === "failed", state.kind);
    assert.equal(state.error.message, "The setup command \"exit 4\" failed with exit code 4.");

    await fs.writeFile(config, setEntry(before, ["setup"], ["ping -n 300 127.0.0.1"]));
    const starting = project.renew("");
    await until("the state names the command", () => {
      const current = now();
      return current.kind === "creating" && current.step.startsWith("Setup 1 of 1: ping");
    });
    await project.stop("");
    await starting;
    assert.equal(now().kind, "none");
  } finally {
    await fs.writeFile(config, before);
    await fs.rm(made, { force: true });
  }
  await project.renew("");
  assert.equal(now().kind, "ready");
  step("setup runs at a start, stops it after an error and can be cancelled");
}

async function tasks(project: Project, provider: Tasks, step: (text: string) => void): Promise<void> {
  const folder = project.folder.uri.fsPath;
  const [config, note, made] = [project.file("").fsPath, project.file("tasks").fsPath, path.join(folder, "task.txt")];
  const before = await fs.readFile(config, "utf8");
  const session = project.session("");
  const now = () => session.state.kind;
  process.env.WINSPACE_TEST_HOST = "leaked";
  /** What a terminal of VS Code would show, and the exit code. */
  const start = (name: string, profile?: string) => {
    const terminal = new TaskTerminal(project, name, profile);
    let output = "";
    terminal.onDidWrite((text) => (output += text));
    const ended = new Promise<number>((resolve) => terminal.onDidClose(resolve));
    terminal.open();
    return { terminal, ended, output: () => output };
  };
  const all = {
    build: "echo Grüße %WINSPACE%& echo host %WINSPACE_TEST_HOST%& exit 3",
    colors: "pwsh -NoProfile -Command \"$PSStyle.OutputRendering = 'Ansi'; $env:FORCE_COLOR; [char]27 + '[32mgreen'\"",
    tools: "where node & where git & where npm",
    wait: "powershell -NoProfile -Command \"[Console]::Out.WriteLine('pid ' + $PID); Start-Sleep 300\"",
    file: "echo from the task>task.txt",
  };
  try {
    const { prepared } = session;
    assert.ok(prepared);
    await fs.writeFile(config, Object.entries(all).reduce((text, [name, command]) => setEntry(text, ["tasks", name], command), before));
    const offered = await until("tasks are offered", async () => {
      const found = await vscode.tasks.fetchTasks({ type: "winspace" });
      return found.length === 5 && found;
    });
    assert.deepEqual(offered.map((t) => [t.name, t.source]).sort(), Object.keys(all).sort().map((name) => [name, "WinSpace"]));
    assert.equal(offered.find((t) => t.name === "build")?.group?.id, vscode.TaskGroup.Build.id);
    await new Promise((r) => setTimeout(r, 1000));
    assert.deepEqual([now(), session.prepared === prepared], ["ready", true], "new tasks need no new space");

    // As from the menu of VS Code
    const chosen = offered.find((t) => t.name === "file");
    assert.ok(chosen);
    const finished = new Promise<void>((resolve) => {
      const listener = vscode.tasks.onDidEndTask((e) => {
        if (e.execution.task.name !== "file") return;
        listener.dispose();
        resolve();
      });
    });
    await vscode.tasks.executeTask(chosen);
    await finished;
    assert.equal(await fs.readFile(made, "utf8"), "from the task\r\n");
    step("tasks are offered by VS Code and run in the space");

    const build = start("build");
    assert.equal(await build.ended, 3);
    assert.ok(build.output().includes(`Grüße ${prepared.space.paths.root}\r\nhost %WINSPACE_TEST_HOST%\r\n`), build.output());
    const colored = start("colors");
    assert.equal(await colored.ended, 0);
    assert.match(colored.output(), /1\r\n\x1b\[32mgreen/);
    step("a task shows umlauts and colors, returns its exit code and sees no variables of the computer");

    // Both exist on the computer of this test
    const tools = start("tools");
    assert.equal(await tools.ended, 1, tools.output());
    assert.doesNotMatch(tools.output(), /\.(exe|cmd)\r/i);
    step("a space contains no Node and no Git that nobody asked for");

    for (const end of ["key", "close"] as const) {
      const wait = start("wait");
      const pid = await until("task runs", () => Number(/pid (\d+)/.exec(wait.output())?.[1] ?? 0) || false);
      if (end === "key") {
        wait.terminal.handleInput("\x03");
        assert.equal(await wait.ended, 130);
        assert.match(wait.output(), /Cancelled/);
      } else wait.terminal.close();
      await until("the program of the task ends", () => !isRunning(pid));
    }
    assert.equal(now(), "ready");
    const ending = start("wait");
    await until("task runs", () => /pid \d+/.test(ending.output()));
    await project.stop("");
    assert.notEqual(await ending.ended, 0);
    step("a task can be cancelled and ends with the space");

    // Starts the space if there is none, also of another profile
    const again = start("build");
    assert.equal(await again.ended, 3);
    assert.match(again.output(), /Starting the space/);
    await fs.writeFile(note, "version: 1\ntasks:\n  build: exit 5\n");
    await until("profile is known", () => project.profiles.includes("tasks"));
    assert.equal(await start("build", "tasks").ended, 5);
    const missing = start("nothing");
    assert.equal(await missing.ended, 1);
    assert.match(missing.output(), /There is no task "nothing" in winspace\.yaml/);
    // An entry in tasks.json
    const own = new vscode.Task({ type: "winspace", task: "build", profile: "tasks" }, project.folder, "own", "WinSpace");
    const resolved = provider.resolveTask(own);
    assert.ok(resolved?.execution);
    assert.equal(resolved.definition, own.definition);
    step("a task starts its space and can name a profile");
  } finally {
    Reflect.deleteProperty(process.env, "WINSPACE_TEST_HOST");
    await fs.rm(note, { force: true });
    await fs.rm(made, { force: true });
    await fs.writeFile(config, before);
  }
  await until("profile is gone", () => !project.profiles.includes("tasks"));
}

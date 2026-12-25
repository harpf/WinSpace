import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import type { Api } from "../../src/vscode/extension.ts";
import type { Project } from "../../src/vscode/projects.ts";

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

  const [project] = (extension.exports as Api).projects.all;
  assert.ok(project);
  const { session } = project;
  await until("the first start ends", () => ["ready", "failed"].includes(session.state.kind), 180_000);
  if (process.platform === "win32") await spaces(project, uri, step);
  else {
    // Without Windows PowerShell there is no space, but a clear message
    const { state } = session;
    assert.ok(state.kind === "failed");
    assert.match(state.error.message, /5\.1/);
    step("failure is reported");
  }
  console.log("ALL OK");
}

/** Runs a line in a new terminal of the space and returns what it wrote to the file $out. */
async function inTerminal(project: Project, choice: string, line: (out: string) => string): Promise<string> {
  const prepared = project.session.prepared;
  assert.ok(prepared);
  const out = path.join(prepared.space.paths.temp, `${choice}.txt`);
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
  const { session } = project;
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

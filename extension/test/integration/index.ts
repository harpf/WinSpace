import assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";

async function until<T>(what: string, check: () => T | undefined | false): Promise<T> {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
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

  const line = document.getText().split(/\r?\n/).findIndex((l) => l.includes("powershell:"));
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
  console.log("ALL OK");
}

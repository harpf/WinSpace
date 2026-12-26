import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { CONFIG_FILE } from "../core/config.ts";
import { problemsOf, type CompanyRules } from "../core/rules.ts";
import { BASE, profileOf } from "../core/profiles.ts";

/** Only files in the project folder count, not those in a subfolder. */
export function profileOfFile(uri: vscode.Uri): string | undefined {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (uri.scheme !== "file" || !folder) return undefined;
  const relative = path.relative(folder.uri.fsPath, uri.fsPath);
  return relative === path.basename(relative) ? profileOf(relative) : undefined;
}

/** Text of winspace.yaml for a profile. The text in the editor counts, also if it is not saved yet. */
export async function baseText(profile: vscode.Uri): Promise<string> {
  const file = path.join(path.dirname(profile.fsPath), CONFIG_FILE);
  const open = vscode.workspace.textDocuments.find((d) => d.uri.scheme === "file" && path.relative(file, d.uri.fsPath) === "");
  return open ? open.getText() : fs.readFile(file, "utf8").catch(() => "");
}

/** Shows the problems of winspace.yaml and of profiles in the editor while they are open. */
export function registerDiagnostics(rules: CompanyRules): vscode.Disposable {
  const collection = vscode.languages.createDiagnosticCollection("winspace");
  const check = async (document: vscode.TextDocument, profile: string) => {
    const version = document.version;
    const problems = problemsOf(document.getText(), profile === BASE ? undefined : await baseText(document.uri), rules.current);
    // Something newer was typed, or the file was closed in the meantime
    if (document.version !== version || document.isClosed) return;
    collection.set(document.uri, problems.map((p) => {
      const range = new vscode.Range(p.start.line, p.start.column, p.end.line, p.end.column);
      const d = new vscode.Diagnostic(range, p.message, vscode.DiagnosticSeverity.Error);
      d.source = "WinSpace";
      d.code = "CONFIG_INVALID";
      return d;
    }));
  };
  const update = (document: vscode.TextDocument) => {
    const profile = profileOfFile(document.uri);
    if (profile === undefined) return;
    void check(document, profile);
    if (profile !== BASE) return;
    // Profiles build on winspace.yaml
    for (const other of vscode.workspace.textDocuments) {
      const p = profileOfFile(other.uri);
      if (p !== undefined && p !== BASE) void check(other, p);
    }
  };
  vscode.workspace.textDocuments.forEach(update);
  rules.onChange(() => vscode.workspace.textDocuments.forEach(update));
  return vscode.Disposable.from(
    collection,
    vscode.workspace.onDidOpenTextDocument(update),
    vscode.workspace.onDidChangeTextDocument((e) => update(e.document)),
    vscode.workspace.onDidCloseTextDocument((d) => collection.delete(d.uri)),
  );
}

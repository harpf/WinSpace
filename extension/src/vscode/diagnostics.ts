import * as path from "node:path";
import * as vscode from "vscode";
import { CONFIG_FILE, parseConfig } from "../core/config.ts";

/** Only the file in the project folder counts, not one in a subfolder. */
export function isConfigFile(uri: vscode.Uri): boolean {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  return uri.scheme === "file" && folder !== undefined && path.relative(folder.uri.fsPath, uri.fsPath).toLowerCase() === CONFIG_FILE;
}

/** Shows the problems of winspace.yaml in the editor while it is open. */
export function registerDiagnostics(): vscode.Disposable {
  const collection = vscode.languages.createDiagnosticCollection("winspace");
  const update = (document: vscode.TextDocument) => {
    if (!isConfigFile(document.uri)) return;
    collection.set(document.uri, parseConfig(document.getText()).problems.map((p) => {
      const range = new vscode.Range(p.start.line, p.start.column, p.end.line, p.end.column);
      const d = new vscode.Diagnostic(range, p.message, vscode.DiagnosticSeverity.Error);
      d.source = "WinSpace";
      d.code = "CONFIG_INVALID";
      return d;
    }));
  };
  vscode.workspace.textDocuments.forEach(update);
  return vscode.Disposable.from(
    collection,
    vscode.workspace.onDidOpenTextDocument(update),
    vscode.workspace.onDidChangeTextDocument((e) => update(e.document)),
    vscode.workspace.onDidCloseTextDocument((d) => collection.delete(d.uri)),
  );
}

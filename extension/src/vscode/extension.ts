import * as vscode from "vscode";
import { registerDiagnostics } from "./diagnostics.ts";

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("WinSpace", { log: true });
  context.subscriptions.push(
    log,
    registerDiagnostics(),
    vscode.commands.registerCommand("winspace.showLog", () => log.show()),
  );
  log.info(`WinSpace ${(context.extension.packageJSON as { version: string }).version} on ${process.platform} ${process.arch}`);
}

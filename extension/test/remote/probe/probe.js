// Only for the remote test: looks at VS Code from inside an extension on the server.
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");

exports.activate = (context) => {
  context.subscriptions.push(vscode.commands.registerCommand("probe.run", async () => {
    const folder = vscode.workspace.workspaceFolders[0].uri.fsPath;
    const result = { remote: vscode.env.remoteName, ui: vscode.env.uiKind, scheme: vscode.workspace.workspaceFolders[0].uri.scheme };
    result.terminals = vscode.window.terminals.map((t) => ({ name: t.name, options: Object.keys(t.creationOptions), space: t.creationOptions.env?.WINSPACE }));
    const file = path.join(folder, "trash me.txt");
    fs.writeFileSync(file, "x");
    result.trash = await vscode.workspace.fs.delete(vscode.Uri.file(file), { useTrash: true }).then(() => "moved", (e) => String(e));
    result.reveal = await Promise.race([vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(folder)).then(() => "ok", (e) => String(e)), new Promise((r) => setTimeout(() => r("no answer"), 5000))]);
    fs.writeFileSync(path.join(path.dirname(folder), "probe.json"), JSON.stringify(result));
  }));
};

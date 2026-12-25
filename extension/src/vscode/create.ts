import * as path from "node:path";
import * as vscode from "vscode";
import { CONFIG_FILE } from "../core/config.ts";
import { createModule, findModules, isModuleName, newestVersions, proposeConfig, type FoundModule } from "../core/generator.ts";
import type { HttpClient } from "../core/http.ts";
import { createFile, profileOf, projectName } from "../core/profiles.ts";

/** "Create winspace.yaml": looks at the project, asks only what it cannot see, never overwrites. */
export async function createProject(http: HttpClient, log: (text: string) => void): Promise<void> {
  const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file");
  const folder = folders.length > 1 ? await vscode.window.showWorkspaceFolderPick({ placeHolder: "For which folder?" }) : folders[0];
  if (!folder) {
    if (folders.length > 0) return;
    const open = "Open Folder";
    if ((await vscode.window.showInformationMessage("WinSpace: open the folder of your project first. It can be empty.", open)) === open) await vscode.commands.executeCommand("vscode.openFolder");
    return;
  }
  const project = folder.uri.fsPath;
  const existing = (await vscode.workspace.fs.readDirectory(folder.uri)).map(([name]) => name).find((name) => profileOf(name) === "");
  if (existing !== undefined) {
    await vscode.window.showTextDocument(vscode.Uri.joinPath(folder.uri, existing));
    void vscode.window.showInformationMessage(`WinSpace: this project already has a ${CONFIG_FILE}.`);
    return;
  }

  const modules = await findModules(project);
  let choice: { module?: FoundModule; create?: boolean } | undefined = modules.length === 1 && modules[0] ? { module: modules[0] } : undefined;
  if (!choice) {
    choice = await vscode.window.showQuickPick([
      ...modules.map((module) => ({ label: `$(library) ${path.posix.basename(module.manifest, ".psd1")}`, description: module.manifest, module })),
      ...(modules.length === 0 ? [{ label: "$(new-folder) New PowerShell module", description: "Creates a small module with a first test", create: true }] : []),
      { label: "$(file-code) Only scripts, no module", description: "PowerShell 5.1, 7 and Pester" },
    ], { ignoreFocusOut: true, placeHolder: modules.length === 0 ? "No PowerShell module was found. What is this project?" : "Which module is this project about?" });
    if (!choice) return;
  }
  let name: string | undefined;
  if (choice.create) {
    name = await vscode.window.showInputBox({
      // The user may want to look at something else in between
      ignoreFocusOut: true,
      prompt: "Name of the new module",
      value: projectName(project).split(/[-_.]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("").replace(/^[^A-Za-z]+/, "") || "MyModule",
      validateInput: (v) => (isModuleName(v) ? undefined : "Letters, digits, _ and dots, starting with a letter"),
    });
    if (name === undefined) return;
  }
  const versions = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "WinSpace: asking for the newest versions" }, () => newestVersions(http, log));
  // winspace.yaml comes last, because the space starts as soon as it exists
  const module = name === undefined ? choice.module : await createModule(project, name);
  const file = await createFile(project, CONFIG_FILE, await proposeConfig(project, versions, module));
  await vscode.window.showTextDocument(vscode.Uri.file(file));
}

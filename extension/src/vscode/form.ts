import { randomBytes } from "node:crypto";
import * as path from "node:path";
import * as vscode from "vscode";
import { WinSpaceError } from "../core/errors.ts";
import { proposeFolderModule } from "../core/folderModules.ts";
import { applyForm, readForm } from "../core/form.ts";
import { openRepository } from "../core/repositories.ts";
import { systemModuleNames } from "../core/systemModules.ts";
import type { FormChange, FormPath, ToExtension, ToForm } from "../core/formTypes.ts";
import { findModules, newestVersions } from "../core/generator.ts";
import type { HttpClient } from "../core/http.ts";
import type { CompanyRules } from "../core/rules.ts";
import { BASE, profileOf } from "../core/profiles.ts";
import { baseText, profileOfFile } from "./diagnostics.ts";
import type { ModuleManager } from "./modules.ts";

export const FORM = "winspace.form";

/**
 * Shows winspace.yaml or a profile as a form. VS Code keeps the text; the form only sends
 * changes to it. So saving, undo and an open text editor work as usual.
 */
export class FormEditor implements vscode.CustomTextEditorProvider {
  readonly #media: vscode.Uri;
  readonly #http: HttpClient;
  readonly #modules: ModuleManager;
  readonly #rules: CompanyRules;
  readonly #log: (text: string) => void;
  /** Forms whose page has started, for the integration test. */
  started = 0;
  /** Changes one after the other, each on the text that the one before has left. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(extension: vscode.Uri, http: HttpClient, modules: ModuleManager, rules: CompanyRules, log: (text: string) => void) {
    this.#media = vscode.Uri.joinPath(extension, "dist");
    this.#http = http;
    this.#modules = modules;
    this.#rules = rules;
    this.#log = log;
  }

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const { webview } = panel;
    webview.options = { enableScripts: true, localResourceRoots: [this.#media] };
    webview.html = this.#html(webview);
    const folder = path.dirname(document.uri.fsPath);
    let choices: { sevens?: string[]; manifests?: string[]; systemNames?: string[] } = {};
    const post = (message: ToForm) => void webview.postMessage(message);
    const show = async () => post({ type: "state", state: readForm(document.getText(), { file: path.basename(document.uri.fsPath), ...choices, rules: this.#rules.current, ...(await this.#base(document)) }) });
    const listeners = [
      vscode.workspace.onDidChangeTextDocument((e) => {
        // A profile also shows values of winspace.yaml
        if (e.document === document || path.relative(folder, path.dirname(e.document.uri.fsPath)) === "" && profileOf(path.basename(e.document.uri.fsPath)) === BASE) void show();
      }),
      webview.onDidReceiveMessage(async (message: ToExtension) => {
        if (message.op === "ready") {
          this.started++;
          await show();
          const [versions, manifests, systemNames] = await Promise.all([newestVersions(this.#http, this.#log), findModules(folder), systemModuleNames()]);
          choices = { sevens: [versions.powershell], manifests: manifests.map((m) => m.manifest), systemNames };
          await show();
          return;
        }
        if (message.op === "openText") {
          await openAs(document.uri, "default");
          return;
        }
        let at: FormPath = "path" in message ? message.path : ["powershell", "dependencies", "name" in message ? message.name : ""];
        try {
          const change = await this.#toChange(document, message);
          if (!change) return;
          at = change.path;
          await this.apply(document, change);
          // Also if the text stays the same, because the form already looks different
          await show();
        } catch (e) {
          if (message.op === "addModule" || message.op === "addFolder" || !(e instanceof WinSpaceError)) void vscode.window.showErrorMessage(`WinSpace: ${e instanceof Error ? e.message : String(e)}`);
          post({ type: "rejected", path: at, message: e instanceof Error ? e.message : String(e) });
        }
      }),
    ];
    panel.onDidDispose(() => {
      for (const l of listeners) l.dispose();
    });
  }

  /** Changes the text, but does not save it. */
  apply(document: vscode.TextDocument, change: FormChange): Promise<void> {
    const next = this.#queue.then(async () => {
      const before = document.getText();
      const after = applyForm(before, change, (await this.#base(document)).base, this.#rules.current);
      if (after === before) return;
      const edit = new vscode.WorkspaceEdit();
      edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(before.length)), after);
      if (!(await vscode.workspace.applyEdit(edit))) throw new WinSpaceError("CONFIG_INVALID", "The file could not be changed.");
    });
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #base(document: vscode.TextDocument): Promise<{ base?: string }> {
    return (profileOfFile(document.uri) ?? BASE) === BASE ? {} : { base: await baseText(document.uri) };
  }

  /** Modules are chosen in the same lists as everywhere else. */
  async #toChange(document: vscode.TextDocument, message: Exclude<ToExtension, { op: "ready" } | { op: "openText" }>): Promise<FormChange | undefined> {
    const project = path.dirname(document.uri.fsPath);
    if (message.op === "addFolder") {
      const found = await this.#modules.pickFolder(project);
      return found && { op: "set", path: ["powershell", "dependencies", found.name], value: { version: found.version, path: found.path } };
    }
    if (message.op !== "addModule" && message.op !== "changeModule") return message;
    const { modules, repositories: listed } = readForm(document.getText(), { file: "", ...(await this.#base(document)) });
    const repositories = Object.fromEntries(listed.filter((r) => r.origin !== "removed").map((r) => [r.name, r.value]));
    if (message.op === "addModule") {
      const found = await this.#modules.pickNew(project, repositories);
      return found && { op: "set", path: ["powershell", "dependencies", found.name], value: found.value };
    }
    const { name } = message;
    const at: FormPath = ["powershell", "dependencies", name];
    const old = modules.find((m) => m.name.toLowerCase() === name.toLowerCase());
    if (old?.folder) {
      const { version } = await proposeFolderModule(project, old.source, name);
      return { op: "set", path: at, value: { version, path: old.source } };
    }
    const address = Object.entries(repositories).find(([r]) => r.toLowerCase() === old?.source.toLowerCase());
    const version = await this.#modules.pickVersion(name, old?.version, address && openRepository(address[0], address[1], { http: this.#http, project }));
    if (version === undefined) return undefined;
    return { op: "set", path: at, value: old && old.source !== "" ? { version, repository: old.source } : version };
  }

  #html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString("base64");
    const uri = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.#media, name)).toString();
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${uri("form.css")}">
<title>WinSpace</title>
</head>
<body>
<main id="form"></main>
<div id="live" class="sr" aria-live="polite"></div>
<script nonce="${nonce}" src="${uri("form.js")}"></script>
</body>
</html>`;
  }
}

/** Changes between form and text in the same place. */
export async function openAs(uri: vscode.Uri, view: typeof FORM | "default"): Promise<void> {
  await vscode.commands.executeCommand("vscode.openWith", uri, view, vscode.window.tabGroups.activeTabGroup.viewColumn);
}

/** File of the active editor, as text or as form. */
export function activeFile(): vscode.Uri | undefined {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  const uri = input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom ? input.uri : undefined;
  return uri && profileOfFile(uri) !== undefined ? uri : undefined;
}

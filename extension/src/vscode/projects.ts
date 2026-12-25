import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { CONFIG_FILE, parseConfig } from "../core/config.ts";
import { WinSpaceError } from "../core/errors.ts";
import type { HttpClient } from "../core/http.ts";
import { prepareSpace, type Prepared } from "../core/prepare.ts";
import type { ScriptFolder } from "../core/powershell.ts";
import { CancelledError, Session, type SessionState } from "../core/session.ts";
import type { ShellChoice, Terminals } from "./terminals.ts";

export interface ProjectContext {
  root: string;
  scripts: ScriptFolder;
  http: HttpClient;
  log: vscode.LogOutputChannel;
  terminals: Terminals;
}

/** One folder of the window that contains a winspace.yaml. */
export class Project {
  readonly folder: vscode.WorkspaceFolder;
  readonly session: Session;
  readonly #context: ProjectContext;

  constructor(folder: vscode.WorkspaceFolder, context: ProjectContext, onChange: () => void) {
    this.folder = folder;
    this.#context = context;
    const { log } = context;
    const say = (text: string) => log.info(`[${folder.name}] ${text}`);
    this.session = new Session(
      (control) => prepareSpace({ project: folder.uri.fsPath, root: context.root, scripts: context.scripts, http: context.http, log: say }, control),
      (state) => {
        if (state.kind === "ready") say(`Space ${this.session.prepared?.space.id ?? ""} is ready`);
        onChange();
      },
    );
  }

  /** Starts the space if necessary. Errors are shown here; undefined means there is no space. */
  async use(): Promise<Prepared | undefined> {
    return this.#guard(() => this.session.start());
  }

  async renew(): Promise<void> {
    const old = this.session.prepared?.space;
    const open = old ? this.#context.terminals.close(old) : [];
    const prepared = await this.#guard(() => this.session.renew());
    if (prepared) for (const choice of open) this.openTerminal(prepared, choice);
  }

  async stop(): Promise<void> {
    const space = this.session.prepared?.space;
    if (space) this.#context.terminals.close(space);
    await this.session.stop();
  }

  openTerminal(prepared: Prepared, choice: ShellChoice): void {
    // After a renewal, a version may be gone from winspace.yaml
    const { terminals } = this.#context;
    terminals.show(prepared, terminals.choices(prepared).includes(choice) ? choice : terminals.choices(prepared)[0] ?? "cmd");
  }

  configSaved(text: string): void {
    this.session.configChanged(parseConfig(text).config);
  }

  async #guard(action: () => Promise<Prepared>): Promise<Prepared | undefined> {
    try {
      return await action();
    } catch (e) {
      if (e instanceof CancelledError) return undefined;
      const { log } = this.#context;
      const text = e instanceof Error ? e.message : String(e);
      log.error(`[${this.folder.name}] ${e instanceof WinSpaceError ? `${e.code}: ` : ""}${text}`);
      if (!(e instanceof WinSpaceError)) log.error(e instanceof Error ? (e.stack ?? "") : "");
      const file = e instanceof WinSpaceError && (e.code === "CONFIG_INVALID" || e.code === "NOT_SUPPORTED") ? "Open winspace.yaml" : undefined;
      // Not awaited: the caller must not wait until the message is closed
      void vscode.window.showErrorMessage(`WinSpace: ${text}`, ...(file ? [file] : ["Try Again"]), "Show Log").then((answer) => {
        if (answer === "Show Log") log.show();
        else if (answer === "Try Again") void this.renew();
        else if (answer) void vscode.window.showTextDocument(vscode.Uri.joinPath(this.folder.uri, CONFIG_FILE));
      });
      return undefined;
    }
  }
}

/** Follows folders and winspace.yaml files of the window. */
export class Projects implements vscode.Disposable {
  readonly #context: ProjectContext;
  readonly #onChange: () => void;
  readonly #projects = new Map<string, Project>();
  readonly #disposables: vscode.Disposable[] = [];

  constructor(context: ProjectContext, onChange: () => void) {
    this.#context = context;
    this.#onChange = onChange;
    const watcher = vscode.workspace.createFileSystemWatcher(`**/${CONFIG_FILE}`);
    const isRoot = (uri: vscode.Uri) => vscode.workspace.workspaceFolders?.some((f) => path.dirname(uri.fsPath) === f.uri.fsPath) ?? false;
    this.#disposables.push(
      watcher,
      watcher.onDidCreate((uri) => void (isRoot(uri) && this.refresh())),
      watcher.onDidDelete((uri) => void (isRoot(uri) && this.refresh())),
      watcher.onDidChange((uri) => {
        const project = [...this.#projects.values()].find((p) => path.dirname(uri.fsPath) === p.folder.uri.fsPath);
        void vscode.workspace.fs.readFile(uri).then((data) => project?.configSaved(Buffer.from(data).toString("utf8")), () => undefined);
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.refresh()),
    );
  }

  get all(): Project[] {
    return [...this.#projects.values()];
  }

  /** Compares with the folders of the window; starts new projects and ends removed ones. */
  refresh(): void {
    const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file" && fs.existsSync(path.join(f.uri.fsPath, CONFIG_FILE)));
    const keys = new Set(folders.map((f) => f.uri.toString()));
    for (const [key, project] of this.#projects) {
      if (keys.has(key)) continue;
      this.#projects.delete(key);
      void project.stop();
    }
    for (const folder of folders) {
      if (this.#projects.has(folder.uri.toString())) continue;
      const project = new Project(folder, this.#context, this.#onChange);
      this.#projects.set(folder.uri.toString(), project);
      void this.#autostart(project);
    }
    this.#onChange();
  }

  async #autostart(project: Project): Promise<void> {
    const text = await fs.promises.readFile(path.join(project.folder.uri.fsPath, CONFIG_FILE), "utf8").catch(() => "");
    // A file with errors is marked in the editor; a message at every start would only disturb
    if (parseConfig(text).config?.autostart) await project.use();
  }

  /** The project of the active editor, the only one, or a choice. */
  async pick(): Promise<Project | undefined> {
    const all = this.all;
    if (all.length < 2) {
      if (all.length === 0) void vscode.window.showInformationMessage(`WinSpace: no folder of this window contains a ${CONFIG_FILE}.`);
      return all[0];
    }
    const uri = vscode.window.activeTextEditor?.document.uri;
    const active = uri && vscode.workspace.getWorkspaceFolder(uri);
    const current = all.find((p) => p.folder === active);
    if (current) return current;
    return (await vscode.window.showQuickPick(all.map((project) => ({ label: project.folder.name, project })), { placeHolder: "Which project?" }))?.project;
  }

  async stopAll(): Promise<void> {
    await Promise.all(this.all.map((p) => p.stop()));
  }

  dispose(): void {
    for (const d of this.#disposables) d.dispose();
  }
}

export function describeState(state: SessionState): { icon: string; text: string } {
  switch (state.kind) {
    case "none": return { icon: "circle-outline", text: "no space" };
    case "creating": return { icon: "sync~spin", text: state.step };
    case "ready": return { icon: "package", text: "ready" };
    case "outdated": return { icon: "warning", text: `${CONFIG_FILE} has changed, renew the space` };
    case "disposing": return { icon: "sync~spin", text: "ending the space" };
    case "failed": return { icon: "error", text: state.error.message };
  }
}

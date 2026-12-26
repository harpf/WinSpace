import * as path from "node:path";
import * as vscode from "vscode";
import type { ConfigResult } from "../core/config.ts";
import { WinSpaceError } from "../core/errors.ts";
import { onEndRequest } from "../core/inventory.ts";
import type { HttpClient } from "../core/http.ts";
import type { CompanyRules } from "../core/rules.ts";
import { moduleHandler, serveModuleRequests } from "../core/moduleRequests.ts";
import { prepareSpace, type Prepared } from "../core/prepare.ts";
import { BASE, listProfiles, loadConfig, profileFile, profileOf, rememberProject } from "../core/profiles.ts";
import type { ScriptFolder } from "../core/powershell.ts";
import { CancelledError, Session, type SessionState } from "../core/session.ts";
import type { ShellChoice, Terminals } from "./terminals.ts";

export interface ProjectContext {
  root: string;
  scripts: ScriptFolder;
  http: HttpClient;
  rules: CompanyRules;
  log: vscode.LogOutputChannel;
  terminals: Terminals;
  /** Remembers the profile of each project for the next start. */
  memory: vscode.Memento;
}

/** Name of a profile for users. */
export const profileLabel = (profile: string) => (profile === BASE ? "default" : profile);

/** One folder of the window that contains a winspace.yaml. Every profile has its own space. */
export class Project {
  readonly folder: vscode.WorkspaceFolder;
  profiles: string[] = [];
  readonly #context: ProjectContext;
  readonly #onChange: () => void;
  readonly #sessions = new Map<string, Session>();
  #active: string;

  constructor(folder: vscode.WorkspaceFolder, context: ProjectContext, onChange: () => void) {
    this.folder = folder;
    this.#context = context;
    this.#onChange = onChange;
    this.#active = context.memory.get<string>(this.#key) ?? BASE;
  }

  get #key(): string {
    return `profile:${this.folder.uri.toString()}`;
  }

  /** Commands without a further choice mean this profile. */
  get active(): string {
    return this.profiles.includes(this.#active) ? this.#active : BASE;
  }

  async setActive(profile: string): Promise<void> {
    this.#active = profile;
    this.#onChange();
    await this.#context.memory.update(this.#key, profile);
  }

  session(profile = this.active): Session {
    let session = this.#sessions.get(profile);
    if (!session) {
      const { root, scripts, http, rules, log } = this.#context;
      const say = (text: string) => log.info(`[${this.#name(profile)}] ${text}`);
      let stopWaiting = () => {};
      let served: { id: string; stop: () => void } | undefined;
      const created: Session = (session = new Session(
        (control) => prepareSpace({ project: this.folder.uri.fsPath, profile, root, scripts, http, readRules: () => rules.read(), log: say }, control),
        (state) => {
          const { prepared } = created;
          const space = prepared?.space;
          // Stays the same when a ready space becomes outdated, so that a request is not cut off
          if (served?.id !== space?.id) {
            served?.stop();
            served = prepared && { id: prepared.space.id, stop: serveModuleRequests(prepared.space.paths.root, moduleHandler({ prepared, scripts, http, readRules: () => rules.read(), log: say })) };
          }
          if (state.kind === "ready" || state.kind === "outdated") {
            stopWaiting();
            if (space) stopWaiting = onEndRequest(space.paths.root, () => {
              say(`Space ${space.id} is ended from another window`);
              void this.stop(profile).then(() => vscode.window.showInformationMessage(`WinSpace: the space of ${this.#name(profile)} was ended from another window.`));
            });
          } else stopWaiting();
          if (state.kind === "ready") say(`Space ${space?.id ?? ""} is ready`);
          this.#onChange();
        },
      ));
      this.#sessions.set(profile, session);
    }
    return session;
  }

  #name(profile: string): string {
    return profile === BASE ? this.folder.name : `${this.folder.name}, ${profile}`;
  }

  /** Reads which profiles exist. Spaces of deleted profiles end. */
  async refresh(): Promise<void> {
    this.profiles = await listProfiles(this.folder.uri.fsPath);
    await Promise.all([...this.#sessions.keys()].filter((p) => !this.profiles.includes(p)).map(async (profile) => {
      await this.stop(profile);
      this.#sessions.delete(profile);
    }));
  }

  config(profile: string): Promise<ConfigResult> {
    return loadConfig(this.folder.uri.fsPath, profile);
  }

  /** Starts the space if necessary. Errors are shown here; undefined means there is no space. */
  async use(profile = this.active): Promise<Prepared | undefined> {
    return this.#guard(profile, () => this.session(profile).start());
  }

  /** Makes a profile the active one and brings its terminal to the front. Other spaces keep running. */
  async switchTo(profile: string): Promise<void> {
    await this.setActive(profile);
    const prepared = await this.use(profile);
    if (!prepared || this.active !== profile || this.#context.terminals.focus(prepared.space)) return;
    this.openTerminal(prepared, this.#context.terminals.choices(prepared)[0] ?? "cmd");
  }

  async renew(profile = this.active): Promise<void> {
    const session = this.session(profile);
    const old = session.prepared?.space;
    const open = old ? this.#context.terminals.close(old) : [];
    const prepared = await this.#guard(profile, () => session.renew());
    if (prepared) for (const choice of open) this.openTerminal(prepared, choice);
  }

  async stop(profile = this.active): Promise<void> {
    const session = this.#sessions.get(profile);
    const space = session?.prepared?.space;
    if (space) this.#context.terminals.close(space);
    await session?.stop();
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.#sessions.keys()].map((p) => this.stop(p)));
  }

  openTerminal(prepared: Prepared, choice: ShellChoice): void {
    // After a renewal, a version may be gone from winspace.yaml
    const { terminals } = this.#context;
    terminals.show(prepared, terminals.choices(prepared).includes(choice) ? choice : terminals.choices(prepared)[0] ?? "cmd");
  }

  /** A change of winspace.yaml can affect all profiles. */
  async configSaved(): Promise<void> {
    await Promise.all([...this.#sessions].map(async ([profile, session]) => {
      const result = await this.config(profile).catch(() => undefined);
      session.configChanged(result?.config);
    }));
    this.#onChange();
  }

  async #guard(profile: string, action: () => Promise<Prepared>): Promise<Prepared | undefined> {
    try {
      return await action();
    } catch (e) {
      if (e instanceof CancelledError) return undefined;
      const { log } = this.#context;
      const text = e instanceof Error ? e.message : String(e);
      log.error(`[${this.#name(profile)}] ${e instanceof WinSpaceError ? `${e.code}: ` : ""}${text}`);
      if (!(e instanceof WinSpaceError)) log.error(e instanceof Error ? (e.stack ?? "") : "");
      const file = e instanceof WinSpaceError && (["CONFIG_INVALID", "NOT_SUPPORTED", "BLOCKED_BY_COMPANY"].includes(e.code)) ? `Open ${profileFile(profile)}` : undefined;
      // Not awaited: the caller must not wait until the message is closed
      void vscode.window.showErrorMessage(`WinSpace: ${text}`, ...(file ? [file] : ["Try Again"]), "Show Log").then((answer) => {
        if (answer === "Show Log") log.show();
        else if (answer === "Try Again") void this.renew(profile);
        else if (answer) void vscode.window.showTextDocument(this.file(profile));
      });
      return undefined;
    }
  }

  file(profile: string): vscode.Uri {
    return vscode.Uri.joinPath(this.folder.uri, profileFile(profile));
  }
}

/** Follows folders, winspace.yaml files and profiles of the window. */
export class Projects implements vscode.Disposable {
  readonly #context: ProjectContext;
  readonly #onChange: () => void;
  readonly #projects = new Map<string, Project>();
  readonly #disposables: vscode.Disposable[] = [];
  #refreshing: Promise<void> = Promise.resolve();

  constructor(context: ProjectContext, onChange: () => void) {
    this.#context = context;
    this.#onChange = onChange;
    const watcher = vscode.workspace.createFileSystemWatcher("**/winspace*.yaml");
    const counts = (uri: vscode.Uri) => profileOf(path.basename(uri.fsPath)) !== undefined
      && (vscode.workspace.workspaceFolders?.some((f) => path.dirname(uri.fsPath) === f.uri.fsPath) ?? false);
    const refresh = (uri: vscode.Uri) => void (counts(uri) && this.refresh());
    this.#disposables.push(
      watcher,
      watcher.onDidCreate(refresh),
      watcher.onDidDelete(refresh),
      watcher.onDidChange((uri) => {
        if (!counts(uri)) return;
        void this.all.find((p) => path.dirname(uri.fsPath) === p.folder.uri.fsPath)?.configSaved();
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.refresh()),
    );
  }

  get all(): Project[] {
    return [...this.#projects.values()];
  }

  /** Compares with the folders of the window; starts new projects and ends removed ones. */
  refresh(): Promise<void> {
    // One after the other, so that a folder never gets two projects
    return (this.#refreshing = this.#refreshing.then(() => this.#refresh()).catch((e: unknown) => this.#context.log.error(String(e))));
  }

  async #refresh(): Promise<void> {
    const found = new Map<string, vscode.WorkspaceFolder>();
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (folder.uri.scheme === "file" && (await listProfiles(folder.uri.fsPath)).length > 0) found.set(folder.uri.toString(), folder);
    }
    for (const [key, project] of this.#projects) {
      if (found.has(key)) continue;
      this.#projects.delete(key);
      void project.stopAll();
    }
    for (const [key, folder] of found) {
      const known = this.#projects.get(key);
      const project = known ?? new Project(folder, this.#context, this.#onChange);
      await project.refresh();
      if (known) continue;
      this.#projects.set(key, project);
      void this.#opened(project);
    }
    this.#onChange();
  }

  async #opened(project: Project): Promise<void> {
    // A file with errors is marked in the editor; a message at every start would only disturb
    const { config } = await project.config(project.active).catch(() => ({ config: undefined }));
    const { folder } = project;
    await rememberProject(this.#context.root, { path: folder.uri.fsPath, name: config?.name ?? folder.name }).then(this.#onChange, (e: unknown) => this.#context.log.warn(String(e)));
    if (config?.autostart) await project.use();
  }

  /** The project of the active editor, the only one, or a choice. */
  async pick(): Promise<Project | undefined> {
    const all = this.all;
    if (all.length < 2) {
      if (all.length === 0) void vscode.window.showInformationMessage("WinSpace: no folder of this window contains a winspace.yaml.");
      return all[0];
    }
    const uri = vscode.window.activeTextEditor?.document.uri;
    const active = uri && vscode.workspace.getWorkspaceFolder(uri);
    const current = all.find((p) => p.folder === active);
    if (current) return current;
    return (await vscode.window.showQuickPick(all.map((project) => ({ label: project.folder.name, project })), { placeHolder: "Which project?" }))?.project;
  }

  async stopAll(): Promise<void> {
    await Promise.all(this.all.map((p) => p.stopAll()));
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
    case "outdated": return { icon: "warning", text: "configuration has changed, renew the space" };
    case "disposing": return { icon: "sync~spin", text: "ending the space" };
    case "failed": return { icon: "error", text: state.error.message };
  }
}

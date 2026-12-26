import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { ownVersions, removeDependency, setDependency, setModule, setPowerShell } from "../core/edit.ts";
import { WinSpaceError } from "../core/errors.ts";
import { proposeFolderModule, type FolderProposal } from "../core/folderModules.ts";
import { moduleVersions, searchModules, type GalleryModule } from "../core/gallery.ts";
import type { ModuleValue } from "../core/formTypes.ts";
import type { HttpClient } from "../core/http.ts";
import { BASE, profileFile } from "../core/profiles.ts";
import { openRepository, type Repository } from "../core/repositories.ts";
import { blockedModule, isModuleAllowed, problemsOf, type CompanyRules } from "../core/rules.ts";
import { findUpdates, type Update } from "../core/updates.ts";
import type { Project } from "./projects.ts";

/** Adds, changes and removes PowerShell modules. The result is always a change of winspace.yaml or of the profile. */
export class ModuleManager {
  readonly #http: HttpClient;
  readonly #rules: CompanyRules;
  readonly #log: (text: string) => void;

  constructor(http: HttpClient, rules: CompanyRules, log: (text: string) => void) {
    this.#http = http;
    this.#rules = rules;
    this.#log = log;
  }

  async add(project: Project, profile: string): Promise<void> {
    const { config } = await project.config(profile);
    const found = await this.pickNew(project.folder.uri.fsPath, config?.powershell.repositories ?? {});
    if (found) await this.#edit(project, profile, (text) => (typeof found.value === "string" ? setDependency(text, found.name, found.value) : setModule(text, found.name, found.value)));
  }

  /** Asks for source, name and version of a new module. */
  async pickNew(project: string, repositories: Record<string, string>): Promise<{ name: string; value: string | ModuleValue } | undefined> {
    let repository = "PSGallery";
    if (Object.keys(repositories).length > 0) {
      const sources = [{ label: "PSGallery", description: "PowerShell Gallery" }, ...Object.entries(repositories).map(([label, description]) => ({ label, description }))];
      const picked = await vscode.window.showQuickPick(sources, { placeHolder: "Where does the module come from?", ignoreFocusOut: true });
      if (!picked) return undefined;
      repository = picked.label;
    }
    const address = repositories[repository];
    if (repository === "PSGallery" || address === undefined) {
      const name = (await this.pickModule())?.name;
      const value = name === undefined ? undefined : await this.pickVersion(name);
      return name === undefined || value === undefined ? undefined : { name, value };
    }
    const name = (await vscode.window.showInputBox({ prompt: `Name of the module in ${repository}`, ignoreFocusOut: true, validateInput: (v) => (/^[A-Za-z0-9_][\w.-]*$/.test(v.trim()) ? undefined : "Enter the name of a module.") }))?.trim();
    const version = name === undefined ? undefined : await this.pickVersion(name, undefined, openRepository(repository, address, { http: this.#http, project }));
    return name === undefined || version === undefined ? undefined : { name, value: { version, repository } };
  }

  async addFromFolder(project: Project, profile: string): Promise<void> {
    const found = await this.pickFolder(project.folder.uri.fsPath);
    if (found) await this.setFolder(project, profile, found);
  }

  /** Name and version come from the manifest in the folder. */
  async pickFolder(project: string): Promise<FolderProposal | undefined> {
    const [picked] = (await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, defaultUri: vscode.Uri.file(path.dirname(project)), title: "Folder of the module", openLabel: "Use Module" })) ?? [];
    return picked && proposeFolderModule(project, picked.fsPath);
  }

  setFolder(project: Project, profile: string, { name, version, path: folder }: FolderProposal): Promise<void> {
    return this.#edit(project, profile, (text) => setModule(text, name, { version, path: folder }));
  }

  async changeVersion(project: Project, profile: string, name: string): Promise<void> {
    const { config } = await project.config(profile);
    const current = config?.powershell.dependencies.find((d) => d.name.toLowerCase() === name.toLowerCase());
    if (current?.source.kind === "path") {
      const { version } = await proposeFolderModule(project.folder.uri.fsPath, current.source.path, name);
      if (version === current.version) void vscode.window.showInformationMessage(`WinSpace: ${name} still has version ${version} in its folder.`);
      else await this.setFolder(project, profile, { name: current.name, version, path: current.source.path });
      return;
    }
    const address = current && config?.powershell.repositories[current.source.repository];
    if (current && address !== undefined) {
      const { repository } = current.source;
      const version = await this.pickVersion(name, current.version, openRepository(repository, address, { http: this.#http, project: project.folder.uri.fsPath }));
      if (version !== undefined && version !== current.version) await this.#edit(project, profile, (text) => setModule(text, current.name, { version, repository }));
      return;
    }
    const version = await this.pickVersion(name, current?.version);
    if (version !== undefined && version !== current?.version) await this.set(project, profile, name, version);
  }

  set(project: Project, profile: string, name: string, version: string): Promise<void> {
    return this.#edit(project, profile, (text) => setDependency(text, name, version));
  }

  /** In a profile, a module of winspace.yaml is marked as removed; the others stay unchanged. */
  async remove(project: Project, profile: string, name: string): Promise<void> {
    const inBase = profile !== BASE && (await project.config(BASE)).config?.powershell.dependencies.some((d) => d.name.toLowerCase() === name.toLowerCase());
    await this.#edit(project, profile, (text) => (inBase ? setDependency(text, name, null) : removeDependency(text, name)));
  }

  async checkUpdates(project: Project, profile: string): Promise<void> {
    const text = (await vscode.workspace.openTextDocument(project.file(profile))).getText();
    const { updates, unknown } = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "WinSpace: looking for newer versions" }, () => findUpdates(this.#http, ownVersions(text), this.#log));
    const missing = unknown.length > 0 ? ` No answer for: ${unknown.join(", ")}.` : "";
    if (updates.length === 0) {
      void vscode.window.showInformationMessage(`WinSpace: ${unknown.length > 0 ? "no newer versions were found." : `all versions in ${profileFile(profile)} are up to date.`}${missing}`);
      return;
    }
    const picked = await vscode.window.showQuickPick(updates.map((update) => ({
      label: update.name, description: `${update.version} → ${update.newest}`, picked: !update.major, update,
      ...(update.major && { detail: "New main version: it may work differently" }),
    })), { canPickMany: true, ignoreFocusOut: true, placeHolder: `Which versions should be raised in ${profileFile(profile)}?${missing}` });
    if (picked && picked.length > 0) await this.applyUpdates(project, profile, picked.map((p) => p.update));
  }

  applyUpdates(project: Project, profile: string, updates: Update[]): Promise<void> {
    return this.#edit(project, profile, (text) => updates.reduce((t, u) => (u.kind === "powershell" ? setPowerShell(t, u.version, u.newest) : setDependency(t, u.name, u.newest)), text));
  }

  /** Changes the file in the editor, so that it can be undone there. */
  async #edit(project: Project, profile: string, change: (text: string) => string): Promise<void> {
    const document = await vscode.workspace.openTextDocument(project.file(profile));
    const [before, unsaved] = [document.getText(), document.isDirty];
    const after = change(before);
    if (after === before) return;
    const base = profile === BASE ? undefined : await fs.readFile(project.file(BASE).fsPath, "utf8");
    // A module that is already blocked must not prevent its own removal
    const old = new Set(problemsOf(before, base, this.#rules.current).map((p) => p.message));
    const added = problemsOf(after, base, this.#rules.current).find((p) => !old.has(p.message));
    if (added) throw new WinSpaceError("CONFIG_INVALID", `${profileFile(profile)} was not changed: ${added.message}`);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(before.length)), after);
    if (!(await vscode.workspace.applyEdit(edit))) throw new WinSpaceError("CONFIG_INVALID", `${profileFile(profile)} could not be changed.`);
    if (unsaved) {
      // The user was working on it and decides when it is saved
      await vscode.window.showTextDocument(document);
      return;
    }
    await document.save();
    await project.configSaved();
    if (project.session(profile).state.kind !== "outdated") return;
    void vscode.window.showInformationMessage(`WinSpace: ${profileFile(profile)} was changed. The space still has the old state.`, "Renew Space").then((answer) => {
      if (answer) void project.renew(profile);
    });
  }

  /** Searches while the user types. */
  pickModule(): Promise<GalleryModule | undefined> {
    const pick = vscode.window.createQuickPick<vscode.QuickPickItem & { module?: GalleryModule }>();
    pick.placeholder = "Search a module in the PowerShell Gallery";
    pick.ignoreFocusOut = true;
    pick.matchOnDescription = pick.matchOnDetail = true;
    let timer: NodeJS.Timeout | undefined;
    let control = new AbortController();
    pick.onDidChangeValue((value) => {
      clearTimeout(timer);
      control.abort();
      if (value.trim().length < 2) return void (pick.items = []);
      timer = setTimeout(() => {
        const mine = (control = new AbortController());
        pick.busy = true;
        searchModules(this.#http, value.trim(), mine.signal).then((found) => {
          if (mine.signal.aborted) return;
          const modules = found.filter((m) => isModuleAllowed(m.name, this.#rules.current));
          pick.items = modules.length > 0
            // Always shown: the Gallery finds more than the text that is visible here
            ? modules.map((module) => ({ label: module.name, description: `${module.version} · ${module.authors}`, detail: module.description.slice(0, 200), alwaysShow: true, module }))
            : [{ label: "Nothing was found", alwaysShow: true }];
          pick.busy = false;
        }, (e: unknown) => {
          if (mine.signal.aborted) return;
          this.#log(`The search failed: ${String(e)}`);
          pick.items = [{ label: "The PowerShell Gallery does not answer", detail: e instanceof Error ? e.message : String(e), alwaysShow: true }];
          pick.busy = false;
        });
      }, 300);
    });
    return new Promise((resolve) => {
      pick.onDidAccept(() => {
        const module = pick.selectedItems[0]?.module;
        if (!module) return;
        resolve(module);
        pick.hide();
      });
      pick.onDidHide(() => {
        clearTimeout(timer);
        control.abort();
        pick.dispose();
        resolve(undefined);
      });
      pick.show();
    });
  }

  async pickVersion(name: string, current?: string, repository?: Repository): Promise<string | undefined> {
    if (!isModuleAllowed(name, this.#rules.current)) throw blockedModule(name, this.#rules.current);
    const versions = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `WinSpace: asking for versions of ${name}` }, () => (repository ? repository.versions(name) : moduleVersions(this.#http, name)));
    if (versions.length === 0) throw new WinSpaceError("VERSION_NOT_FOUND", `${repository?.name ?? "The PowerShell Gallery"} has no finished version of ${name} that WinSpace supports.`);
    const items = versions.map((label, i): vscode.QuickPickItem => ({ label, description: [i === 0 ? "newest" : "", label === current ? "current" : ""].filter(Boolean).join(" · ") }));
    const picked = await vscode.window.showQuickPick(items, { placeHolder: `Which version of ${name}?`, ignoreFocusOut: true });
    return picked?.label;
  }
}

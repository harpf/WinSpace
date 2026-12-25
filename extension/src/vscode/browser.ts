import * as path from "node:path";
import * as vscode from "vscode";
import type { Config } from "../core/config.ts";
import { BASE, listProjects, listTemplates, templateFolder, type KnownProject } from "../core/profiles.ts";
import { describeState, profileLabel, type Project, type Projects } from "./projects.ts";

/** Entries of the WinSpace view. Commands get the entry that was clicked. */
export type Entry =
  | { kind: "folder"; project: Project }
  | { kind: "profile"; project: Project; profile: string }
  | { kind: "detail"; project: Project; profile: string; label: string; description: string; icon: string }
  | { kind: "known"; known: KnownProject }
  | { kind: "template"; template: string };

/** What a space contains, one line per tool, module and variable. Values of variables stay out. */
export function details(config: Config): Map<string, { text: string; icon: string }> {
  const { tools, powershell } = config;
  const lines = new Map<string, { text: string; icon: string }>();
  for (const v of tools.powershell) lines.set(`PowerShell ${v}`, { text: "", icon: "terminal-powershell" });
  for (const t of ["node", "python", "git"] as const) if (tools[t] !== undefined) lines.set(t, { text: tools[t], icon: "tools" });
  for (const d of powershell.dependencies) {
    const from = d.source.kind === "path" ? d.source.path : d.source.repository === "PSGallery" ? "" : d.source.repository;
    lines.set(d.name, { text: [d.version, from].filter(Boolean).join(" · "), icon: "library" });
  }
  for (const name of Object.keys(config.env)) lines.set(name, { text: "variable", icon: "symbol-variable" });
  return lines;
}

class Tree implements vscode.TreeDataProvider<Entry> {
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.#changed.event;
  readonly #children: (parent?: Entry) => Promise<Entry[]>;

  constructor(children: (parent?: Entry) => Promise<Entry[]>) {
    this.#children = children;
  }

  refresh(): void {
    this.#changed.fire();
  }

  getChildren(parent?: Entry): Promise<Entry[]> {
    return this.#children(parent);
  }

  getTreeItem(entry: Entry): vscode.TreeItem {
    return describeEntry(entry);
  }
}

const open = (uri: vscode.Uri): vscode.Command => ({ command: "vscode.open", title: "Open", arguments: [uri] });

function describeEntry(entry: Entry): vscode.TreeItem {
  const { Collapsed, Expanded, None } = vscode.TreeItemCollapsibleState;
  switch (entry.kind) {
    case "folder": {
      const item = new vscode.TreeItem(entry.project.folder.name, Expanded);
      item.iconPath = vscode.ThemeIcon.Folder;
      return item;
    }
    case "profile": {
      const { project, profile } = entry;
      const { state } = project.session(profile);
      const { icon, text } = describeState(state);
      const item = new vscode.TreeItem(profileLabel(profile), Collapsed);
      item.id = `${project.folder.uri.toString()}|${profile}`; // stays open while its state changes
      item.description = [project.active === profile ? "active" : "", state.kind === "none" ? "" : text].filter(Boolean).join(" · ");
      item.tooltip = `${project.file(profile).fsPath}\n${text}`;
      item.iconPath = new vscode.ThemeIcon(icon);
      item.contextValue = `profile-${state.kind === "none" || state.kind === "failed" ? "stopped" : "running"}`;
      item.command = open(project.file(profile));
      return item;
    }
    case "detail": {
      const item = new vscode.TreeItem(entry.label, None);
      item.description = entry.description;
      item.iconPath = new vscode.ThemeIcon(entry.icon);
      item.command = open(entry.project.file(entry.profile));
      return item;
    }
    case "known": {
      const { known } = entry;
      const item = new vscode.TreeItem(known.name, None);
      item.description = path.dirname(known.path);
      item.tooltip = `${known.path}\nLast opened: ${new Date(known.opened).toLocaleString()}`;
      item.iconPath = new vscode.ThemeIcon("repo");
      item.contextValue = "known";
      item.command = { command: "winspace.openProject", title: "Open", arguments: [entry] };
      return item;
    }
    case "template": {
      const item = new vscode.TreeItem(entry.template, None);
      item.iconPath = new vscode.ThemeIcon("file");
      item.contextValue = "template";
      item.command = { command: "winspace.editTemplate", title: "Edit", arguments: [entry] };
      return item;
    }
  }
}

async function profileDetails(project: Project, profile: string): Promise<Entry[]> {
  const { config } = await project.config(profile).catch(() => ({ config: undefined }));
  const at = { kind: "detail", project, profile } as const;
  if (!config) return [{ ...at, label: "The file has errors", description: "", icon: "error" }];
  const base = profile === BASE ? undefined : (await project.config(BASE)).config;
  const inBase = base && details(base);
  const own = details(config);
  const removed: Entry[] = [...(inBase?.keys() ?? [])].filter((label) => !own.has(label)).map((label) => ({ ...at, label, icon: "circle-slash", description: "not in this profile" }));
  return [...own].map(([label, { text, icon }]): Entry => {
    const old = inBase?.get(label);
    const mark = !inBase ? "" : !old ? "only here" : old.text !== text ? `instead of ${old.text}` : "";
    return { ...at, label, icon, description: [text, mark].filter(Boolean).join(" · ") };
  }).concat(removed);
}

/** The three lists of the WinSpace view: profiles of the window, known projects, templates. */
export class Browser implements vscode.Disposable {
  readonly profiles: vscode.TreeDataProvider<Entry>;
  readonly #trees: Tree[];
  readonly #disposables: vscode.Disposable[];

  constructor(root: string, projects: () => Projects) {
    const profiles = new Tree(async (parent) => {
      if (parent?.kind === "profile") return profileDetails(parent.project, parent.profile);
      const { all } = projects();
      if (!parent && all.length > 1) return all.map((project) => ({ kind: "folder", project }));
      const project = parent?.kind === "folder" ? parent.project : all[0];
      return project?.profiles.map((profile) => ({ kind: "profile", project, profile })) ?? [];
    });
    const known = new Tree(async () => (await listProjects(root)).map((k) => ({ kind: "known", known: k })));
    const templates = new Tree(async () => (await listTemplates(root)).map((template) => ({ kind: "template", template })));
    // Templates can also be added and deleted in the Explorer of Windows
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(templateFolder(root)), "*.yaml"));
    this.profiles = profiles;
    this.#trees = [profiles, known, templates];
    this.#disposables = [
      watcher, watcher.onDidCreate(() => templates.refresh()), watcher.onDidDelete(() => templates.refresh()),
      vscode.window.registerTreeDataProvider("winspace.profiles", profiles),
      vscode.window.registerTreeDataProvider("winspace.projects", known),
      vscode.window.registerTreeDataProvider("winspace.templates", templates),
    ];
  }

  refresh(): void {
    for (const tree of this.#trees) tree.refresh();
  }

  dispose(): void {
    for (const d of this.#disposables) d.dispose();
  }
}

import * as path from "node:path";
import * as vscode from "vscode";
import type { CompanyTemplates } from "../core/companyTemplates.ts";
import { combinationsOf } from "../core/matrix.ts";
import type { Config } from "../core/config.ts";
import { formatSize, takeInventory, type ArchiveInfo, type SpaceInfo } from "../core/inventory.ts";
import { BASE, listProjects, listTemplates, templateFolder, type KnownProject } from "../core/profiles.ts";
import { describeState, profileLabel, type Project, type Projects } from "./projects.ts";

/** Entries of the WinSpace view. Commands get the entry that was clicked. */
export type Entry =
  | { kind: "folder"; project: Project }
  | { kind: "profile"; project: Project; profile: string }
  | { kind: "detail"; project: Project; profile: string; label: string; description: string; icon: string; module?: boolean }
  | { kind: "known"; known: KnownProject }
  /** With "company": from the folder of the company, only to read. */
  | { kind: "template"; template: string; company?: string }
  | { kind: "problem"; label: string; text: string }
  | { kind: "group"; label: string; description: string; context: string; children: Entry[] }
  | { kind: "space"; space: SpaceInfo }
  | { kind: "archive"; archive: ArchiveInfo };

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
  const { testMatrix } = powershell;
  if (testMatrix.powershell || Object.keys(testMatrix.dependencies).length > 0) lines.set("Test matrix", { text: `${combinationsOf(config).length} test runs`, icon: "beaker" });
  const tasks = Object.keys(config.tasks);
  if (tasks.length > 0) lines.set("Tasks", { text: tasks.join(", "), icon: "checklist" });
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
      item.contextValue = `${profile === BASE ? "base" : "profile"}-${state.kind === "none" || state.kind === "failed" ? "stopped" : "running"}`;
      item.command = open(project.file(profile));
      return item;
    }
    case "detail": {
      const item = new vscode.TreeItem(entry.label, None);
      item.description = entry.description;
      item.iconPath = new vscode.ThemeIcon(entry.icon);
      if (entry.module) item.contextValue = "module";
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
      const { company } = entry;
      item.iconPath = new vscode.ThemeIcon(company === undefined ? "file" : "organization");
      item.contextValue = company === undefined ? "template" : "company-template";
      item.command = company === undefined ? { command: "winspace.editTemplate", title: "Edit", arguments: [entry] } : { command: "winspace.viewTemplate", title: "View", arguments: [entry] };
      if (company !== undefined) {
        item.description = "company · read-only";
        item.tooltip = path.join(company, `${entry.template}.yaml`);
      }
      return item;
    }
    case "problem": {
      const item = new vscode.TreeItem(entry.label, None);
      item.iconPath = new vscode.ThemeIcon("warning");
      item.description = item.tooltip = entry.text;
      return item;
    }
    case "group": {
      const item = new vscode.TreeItem(entry.label, entry.children.length > 0 ? Expanded : None);
      item.id = entry.label;
      item.description = entry.description;
      item.contextValue = entry.context;
      return item;
    }
    case "space": {
      const { id, owner, kind, kept, project, profile, created, size } = entry.space;
      const item = new vscode.TreeItem(`${path.basename(project) || id}${profile === BASE ? "" : `, ${profile}`}`, None);
      const where = kept && owner === "other" ? "command line" : { own: "this window", other: "other window", left: "left behind" }[owner];
      item.id = id;
      item.description = [kind === "test" ? "test run" : "", where, formatSize(size)].filter(Boolean).join(" · ");
      item.tooltip = [project, `Space ${id}`, created && `Created: ${created.toLocaleString()}`].filter(Boolean).join("\n");
      item.iconPath = new vscode.ThemeIcon(owner === "left" ? "debris" : kept ? "terminal" : kind === "test" ? "beaker" : "package");
      item.contextValue = owner === "left" ? "space-left" : `space-${kind}`;
      return item;
    }
    case "archive": {
      const { id, title, size } = entry.archive;
      const item = new vscode.TreeItem(title ?? `${id.slice(0, 12)}...`, None);
      item.id = id;
      item.description = formatSize(size) + (title === undefined ? " · used by no known project" : "");
      item.tooltip = id;
      item.iconPath = new vscode.ThemeIcon("file-zip");
      item.contextValue = "archive";
      return item;
    }
  }
}

async function storageEntries(root: string): Promise<Entry[]> {
  const { spaces, archives, trash } = await takeInventory(root);
  const total = (list: { size: number }[]) => (list.length === 0 ? "none" : `${list.length} · ${formatSize(list.reduce((sum, e) => sum + e.size, 0))}`);
  return [
    { kind: "group", label: "Spaces", description: total(spaces), context: "spaces", children: spaces.map((space) => ({ kind: "space", space })) },
    { kind: "group", label: "Downloads", description: total(archives), context: "archives", children: archives.map((archive) => ({ kind: "archive", archive })) },
    ...(trash > 0 ? [{ kind: "group", label: "Waiting for deletion", description: `${formatSize(trash)} · still in use`, context: "trash", children: [] } satisfies Entry] : []),
  ];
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
    return { ...at, label, icon, module: icon === "library", description: [text, mark].filter(Boolean).join(" · ") };
  }).concat(removed);
}

/** The lists of the WinSpace view: profiles of the window, known projects, templates, storage. */
export class Browser implements vscode.Disposable {
  readonly profiles: vscode.TreeDataProvider<Entry>;
  readonly storage: vscode.TreeDataProvider<Entry>;
  readonly templates: vscode.TreeDataProvider<Entry>;
  readonly #trees: Tree[];
  readonly #storage: Tree;
  #timer: NodeJS.Timeout | undefined;
  readonly #disposables: vscode.Disposable[];

  constructor(root: string, projects: () => Projects, company: CompanyTemplates) {
    const profiles = new Tree(async (parent) => {
      if (parent?.kind === "profile") return profileDetails(parent.project, parent.profile);
      const { all } = projects();
      if (!parent && all.length > 1) return all.map((project) => ({ kind: "folder", project }));
      const project = parent?.kind === "folder" ? parent.project : all[0];
      return project?.profiles.map((profile) => ({ kind: "profile", project, profile })) ?? [];
    });
    const known = new Tree(async () => (await listProjects(root)).map((k) => ({ kind: "known", known: k })));
    const templates = new Tree(async (): Promise<Entry[]> => {
      const { folder, names, problem } = company.current;
      return [
        ...(problem === undefined ? [] : [{ kind: "problem", label: "Templates of the company", text: problem } satisfies Entry]),
        ...(folder === undefined ? [] : names.map((template): Entry => ({ kind: "template", template, company: folder }))),
        ...(await listTemplates(root)).map((template): Entry => ({ kind: "template", template })),
      ];
    });
    company.onChange(() => templates.refresh());
    const templateView = vscode.window.createTreeView("winspace.templates", { treeDataProvider: templates });
    const storage = new Tree(async (parent) => (parent?.kind === "group" ? parent.children : storageEntries(root)));
    // Templates can also be added and deleted in the Explorer of Windows
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(templateFolder(root)), "*.yaml"));
    this.profiles = profiles;
    this.storage = storage;
    this.templates = templates;
    this.#trees = [profiles, known, templates];
    this.#storage = storage;
    this.#disposables = [
      watcher, watcher.onDidCreate(() => templates.refresh()), watcher.onDidDelete(() => templates.refresh()),
      vscode.window.registerTreeDataProvider("winspace.profiles", profiles),
      vscode.window.registerTreeDataProvider("winspace.projects", known),
      templateView,
      // A share cannot be watched reliably
      templateView.onDidChangeVisibility(({ visible }) => visible && void company.refresh()),
      vscode.window.registerTreeDataProvider("winspace.storage", storage),
    ];
  }

  refresh(): void {
    for (const tree of this.#trees) tree.refresh();
    // Sizes are counted anew, so not at every single step of a start
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#storage.refresh(), 1000);
  }

  dispose(): void {
    clearTimeout(this.#timer);
    for (const d of this.#disposables) d.dispose();
  }
}

import * as fs from "node:fs/promises";
import { homedir } from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { CompanyTemplates } from "../core/companyTemplates.ts";
import { deleteAllArchives, deleteArchive } from "../core/delete.ts";
import { WinSpaceError } from "../core/errors.ts";
import { HttpClient } from "../core/http.ts";
import { requestEnd } from "../core/inventory.ts";
import { BASE, createFile, forgetProject, isProfileName, listTemplates, newProfileText, profileFile, readTemplate, saveTemplate, templateFolder, useTemplate, type Template } from "../core/profiles.ts";
import { CompanyRules, describeRules } from "../core/rules.ts";
import { cleanLeftovers } from "../core/space.ts";
import { checkSystem, describeChecks } from "../core/systemCheck.ts";
import { registerAssist } from "./assist.ts";
import { Browser, type Entry } from "./browser.ts";
import { createProject } from "./create.ts";
import { registerDiagnostics } from "./diagnostics.ts";
import * as files from "./files.ts";
import { activeFile, FORM, FormEditor, openAs } from "./form.ts";
import { ModuleManager } from "./modules.ts";
import { LoginStorage } from "./logins.ts";
import { describeState, profileLabel, Projects, type Project, type ProjectContext } from "./projects.ts";
import { Tasks, TASK_TYPE } from "./tasks.ts";
import { Terminals } from "./terminals.ts";
import { TestExplorer } from "./tests.ts";

/** Documents of this kind can only be read. */
const COMPANY = "winspace-company";
const CHECK = vscode.Uri.parse("winspace-check:/WinSpace%20system%20check.md");

let projects: Projects | undefined;
let tests: TestExplorer | undefined;

/** For the integration test. */
export interface Api {
  projects: Projects;
  browser: Browser;
  tests: TestExplorer;
  modules: ModuleManager;
  form: FormEditor;
  logins: LoginStorage;
  tasks: Tasks;
}

export function activate(context: vscode.ExtensionContext): Api | undefined {
  const log = vscode.window.createOutputChannel("WinSpace", { log: true });
  const settings = vscode.workspace.getConfiguration("winspace");
  const root = settings.get<string>("root") || path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), ".local", "share"), "winspace");
  log.info(`WinSpace ${(context.extension.packageJSON as { version: string }).version} on ${process.platform} ${process.arch}, folder ${root}`);

  const status = vscode.window.createStatusBarItem("winspace.status", vscode.StatusBarAlignment.Left);
  status.name = "WinSpace";
  status.command = "winspace.menu";
  const scripts = path.join(context.extensionPath, "scripts");
  const terminals = new Terminals(scripts);
  const http = new HttpClient({ allowHttpFor: settings.get<string[]>("allowHttpFor") ?? [] });
  const logins = new LoginStorage(context);
  http.logins = logins.logins;
  const rules = new CompanyRules(http);
  const company = new CompanyTemplates(rules);
  const browser: Browser = new Browser(root, () => current, company);
  rules.onChange(() => void company.refresh());
  company.onChange(() => {
    if (company.current.problem !== undefined) log.warn(company.current.problem);
  });
  const shared: ProjectContext = { root, terminals, log, scripts, memory: context.workspaceState, http, rules };
  const explorer: TestExplorer = (tests = new TestExplorer(shared, () => current));
  const current: Projects = (projects = new Projects(shared, () => {
    void vscode.commands.executeCommand("setContext", "winspace.active", current.all.length > 0);
    showStatus(status, current);
    browser.refresh();
    explorer.refreshSoon();
  }));

  const tasks = new Tasks(() => current);
  const modules = new ModuleManager(http, rules, (text) => log.info(text));
  const form = new FormEditor(context.extensionUri, http, modules, rules, (text) => log.info(text));
  /** The clicked entry of the view, otherwise the active profile. */
  const target = async (entry?: Entry): Promise<{ project: Project; profile: string } | undefined> => {
    if (entry && (entry.kind === "profile" || entry.kind === "detail")) return entry;
    const project = await current.pick();
    return project && { project, profile: project.active };
  };
  const askName = async (prompt: string, value = "") => vscode.window.showInputBox({
    prompt, value, validateInput: (v) => (isProfileName(v) ? undefined : "Up to 40 letters, digits, _ and -, starting with a letter or digit"),
  });
  type TemplateEntry = Extract<Entry, { kind: "template" }>;
  /** "from": which ones to offer if none was clicked. */
  const pickTemplate = async (entry: Entry | undefined, from: "own" | "company" | "all"): Promise<TemplateEntry | undefined> => {
    if (entry?.kind === "template") return entry;
    const { folder, names, problem } = from === "own" ? { names: [] } : await company.refresh();
    const items = [
      ...(folder === undefined ? [] : names.map((template) => ({ label: `$(organization) ${template}`, description: "company", entry: { kind: "template", template, company: folder } satisfies TemplateEntry }))),
      ...(from === "company" ? [] : (await listTemplates(root)).map((template) => ({ label: `$(file) ${template}`, description: "", entry: { kind: "template", template } satisfies TemplateEntry }))),
    ];
    if (problem !== undefined) void vscode.window.showWarningMessage(`WinSpace: ${problem}`);
    else if (items.length === 0) void vscode.window.showInformationMessage(from === "company" ? "WinSpace: your company offers no templates on this computer." : "WinSpace: there are no templates yet. \"Save as Template\" creates one from a profile.");
    return items.length === 0 ? undefined : (await vscode.window.showQuickPick(items, { placeHolder: "Which template?" }))?.entry;
  };
  const templateText = (entry: TemplateEntry): Promise<Template> => (entry.company === undefined ? readTemplate(root, entry.template) : company.read(entry.template));
  const viewed = new Map<string, string>();
  const viewChanged = new vscode.EventEmitter<vscode.Uri>();
  const show = async (file: string) => void (await vscode.window.showTextDocument(vscode.Uri.file(file)));

  let checkText = "";
  const checkChanged = new vscode.EventEmitter<vscode.Uri>();

  const commands: Record<string, (entry?: Entry) => unknown> = {
    showLog: () => log.show(),
    start: async (entry) => {
      const t = await target(entry);
      await t?.project.use(t.profile);
    },
    renew: async (entry) => {
      const t = await target(entry);
      await t?.project.renew(t.profile);
    },
    stop: async (entry) => {
      const t = await target(entry);
      await t?.project.stop(t.profile);
    },
    terminal: async (entry) => {
      const t = await target(entry);
      const prepared = await t?.project.use(t.profile);
      if (!t || !prepared) return;
      const choice = await vscode.window.showQuickPick(terminals.choices(prepared).map((c) => ({ label: c === "cmd" ? "cmd" : `PowerShell ${c}`, c })), { placeHolder: "Which shell?" });
      // The space may have been renewed while the list was open
      const latest = t.project.session(t.profile).prepared;
      if (choice && latest) t.project.openTerminal(latest, choice.c);
    },
    switchProfile: async (entry) => {
      if (entry?.kind === "profile") return entry.project.switchTo(entry.profile);
      const project = await current.pick();
      if (!project) return;
      const picked = await vscode.window.showQuickPick(project.profiles.map((profile) => {
        const { icon, text } = describeState(project.session(profile).state);
        return { label: `$(${icon}) ${profileLabel(profile)}`, description: `${text}${profile === project.active ? " · active" : ""}`, profile };
      }), { placeHolder: "Switch to which profile? Other spaces keep running." });
      if (picked) await project.switchTo(picked.profile);
    },
    create: () => createProject(shared.http, (text) => log.info(text)),
    runTests: () => explorer.runAll(),
    runTask: async (entry) => {
      const t = await target(entry);
      if (t) await tasks.choose(t.project, t.profile);
    },
    createProfile: async () => {
      const project = await current.pick();
      const name = project && (await askName("Name of the new profile, for example ps5"));
      if (name) await show(await createFile(project.folder.uri.fsPath, profileFile(name), newProfileText));
    },
    saveAsTemplate: async (entry) => {
      const t = await target(entry);
      const name = t && (await askName("Name of the template on this computer", t.profile));
      if (!name) return;
      await saveTemplate(root, name, await fs.readFile(t.project.file(t.profile).fsPath, "utf8"));
      browser.refresh();
    },
    duplicate: async (entry) => {
      if (entry?.kind !== "profile" && entry?.kind !== "template") return;
      const name = await askName("Name of the copy", entry.kind === "template" && entry.company !== undefined ? entry.template : `${entry.kind === "profile" ? entry.profile : entry.template}-copy`.slice(0, 40));
      if (name === undefined) return;
      await show(entry.kind === "profile" ? await files.duplicateProfile(entry.project, entry.profile, name) : await files.duplicateTemplate(root, await templateText(entry), name));
      browser.refresh();
    },
    rename: async (entry) => {
      if ((entry?.kind !== "profile" && entry?.kind !== "template") || isCompany(entry)) return;
      const old = entry.kind === "profile" ? entry.profile : entry.template;
      const running = entry.kind === "profile" && entry.project.session(old).prepared !== undefined;
      const name = await askName(`New name for ${old}${running ? ". Its space ends and its terminals are closed" : ""}`, old);
      if (name === undefined || name === old) return;
      await (entry.kind === "profile" ? files.renameProfile(entry.project, old, name) : files.renameTemplate(root, old, name));
      browser.refresh();
    },
    delete: async (entry) => {
      if ((entry?.kind !== "profile" && entry?.kind !== "template") || isCompany(entry)) return;
      if (vscode.env.remoteName !== undefined) {
        // VS Code has a recycle bin only for files of the computer where its window runs
        const file = entry.kind === "profile" ? entry.project.file(entry.profile) : vscode.Uri.file(path.join(templateFolder(root), `${entry.template}.yaml`));
        const showIt = entry.kind === "profile" ? "Show File" : "Open Folder";
        const picked = await vscode.window.showInformationMessage(`WinSpace deletes your files only to the recycle bin, and there is none through a remote connection. Delete ${path.basename(file.fsPath)} yourself in the Explorer view.`, showIt);
        if (picked === showIt) await (entry.kind === "profile" ? vscode.commands.executeCommand("revealInExplorer", file) : openTemplates(root));
        return;
      }
      const sure = "Move to Recycle Bin";
      const text = entry.kind === "profile" ? `Delete the profile ${entry.profile}? Its space ends and its terminals are closed.` : `Delete the template ${entry.template}? Projects that used it stay as they are.`;
      if ((await vscode.window.showWarningMessage(text, { modal: true }, sure)) !== sure) return;
      await (entry.kind === "profile" ? files.deleteProfile(entry.project, entry.profile) : files.deleteTemplate(root, entry.template));
      browser.refresh();
    },
    checkSystem: async () => {
      const results = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "WinSpace: checking this computer", cancellable: false }, () => checkSystem({ root, http, readRules: () => rules.read(), readTemplates: () => company.refresh() }));
      checkText = describeChecks(results, (context.extension.packageJSON as { version: string }).version);
      for (const r of results) if (r.status !== "ok") log.warn(`System check, ${r.name}: ${r.text}`);
      checkChanged.fire(CHECK);
      browser.refresh();
      await vscode.commands.executeCommand("markdown.showPreview", CHECK);
      return results;
    },
    editTemplate: async (entry) => {
      if (isCompany(entry)) return;
      const picked = await pickTemplate(entry, "own");
      if (picked) await show(path.join(templateFolder(root), `${picked.template}.yaml`));
    },
    viewTemplate: async (entry) => {
      const picked = await pickTemplate(entry, "company");
      if (picked?.company === undefined) return;
      const uri = vscode.Uri.from({ scheme: COMPANY, path: `/${picked.template}.yaml` });
      viewed.set(uri.path, (await templateText(picked)).text);
      viewChanged.fire(uri); // may be open with an older text
      await vscode.window.showTextDocument(uri);
    },
    refreshTemplates: async () => {
      await rules.read();
      await company.refresh();
      browser.refresh();
    },
    useTemplate: async (entry) => {
      const picked = await pickTemplate(entry, "all");
      if (!picked) return;
      const folders = vscode.workspace.workspaceFolders ?? [];
      const folder = folders.length > 1 ? await vscode.window.showWorkspaceFolderPick() : folders[0];
      if (!folder) return void (folders.length === 0 && vscode.window.showInformationMessage("WinSpace: open a folder first."));
      const exists = current.all.some((p) => p.folder.uri.toString() === folder.uri.toString());
      const profile = exists ? await askName("Name of the profile in this project", picked.template) : BASE;
      if (profile !== undefined) await show(await useTemplate(await templateText(picked), folder.uri.fsPath, profile));
    },
    openTemplates: () => openTemplates(root),
    openProject: (entry) => openFolder(entry, false),
    openProjectInNewWindow: (entry) => openFolder(entry, true),
    forgetProject: async (entry) => {
      if (entry?.kind !== "known") return;
      await forgetProject(root, entry.known.path);
      browser.refresh();
    },
    openForm: async (entry) => {
      const file = entry ? undefined : activeFile();
      const t = file ? undefined : await target(entry);
      const uri = file ?? t?.project.file(t.profile);
      if (uri) await openAs(uri, FORM);
    },
    openText: async () => {
      const uri = activeFile();
      if (uri) await openAs(uri, "default");
    },
    addModule: async (entry) => {
      const t = await target(entry);
      if (t) await modules.add(t.project, t.profile);
    },
    addFolderModule: async (entry) => {
      const t = await target(entry);
      if (t) await modules.addFromFolder(t.project, t.profile);
    },
    changeModule: async (entry) => {
      if (entry?.kind === "detail") await modules.changeVersion(entry.project, entry.profile, entry.label);
    },
    removeModule: async (entry) => {
      if (entry?.kind === "detail") await modules.remove(entry.project, entry.profile, entry.label);
    },
    checkUpdates: async (entry) => {
      const t = await target(entry);
      if (t) await modules.checkUpdates(t.project, t.profile);
    },
    refreshStorage: () => browser.refresh(),
    endSpace: async (entry) => {
      if (entry?.kind !== "space") return;
      const { id, owner, kept, project: folder } = entry.space;
      if (owner === "own") {
        for (const p of current.all) for (const profile of p.profiles) if (p.session(profile).prepared?.space.id === id) await p.stop(profile);
      } else if (owner === "other") {
        const sure = "End Space";
        const text = kept ? `End the space of ${folder} that "winspace start" has created? Programs in it end.` : `End the space of ${folder} in another window? Its terminals are closed there.`;
        if ((await vscode.window.showWarningMessage(text, { modal: true }, sure)) !== sure) return;
        const ended = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `WinSpace: waiting for the ${kept ? "command line" : "other window"}` }, () => requestEnd(root, id));
        if (!ended) void vscode.window.showWarningMessage(kept ? "WinSpace: the process of \"winspace start\" does not react." : "WinSpace: the other window does not react. Close it, then use \"Clean Up\".");
      }
      browser.refresh();
    },
    cleanUp: async () => {
      const { removed, left } = await cleanLeftovers(root);
      browser.refresh();
      void vscode.window.showInformationMessage(`WinSpace: ${removed.length} spaces of closed windows were deleted${left.length > 0 ? `, ${left.length} are still in use` : ""}. Spaces in use stay.`);
    },
    deleteArchive: async (entry) => {
      if (entry?.kind !== "archive") return;
      await deleteArchive(root, entry.archive.id);
      browser.refresh();
    },
    deleteLogin: () => logins.deleteChosen(),
    deleteArchives: async () => {
      const { deleted, left } = await deleteAllArchives(root);
      browser.refresh();
      void vscode.window.showInformationMessage(`WinSpace: ${deleted} archives deleted${left > 0 ? `, ${left} are in use` : ""}. They are loaded again when needed.`);
    },
    menu: async () => {
      const picked = await vscode.window.showQuickPick([
        { label: "$(arrow-swap) Switch Profile", command: "switchProfile" },
        { label: "$(terminal) Open Terminal", command: "terminal" },
        { label: "$(checklist) Run Task", command: "runTask" },
        { label: "$(beaker) Run Tests in Fresh Spaces", command: "runTests" },
        { label: "$(refresh) Renew Space", description: "Replaces it with an empty one", command: "renew" },
        { label: "$(stop-circle) End Space", command: "stop" },
        { label: "$(preview) Open Form", description: "Change winspace.yaml or the active profile in fields", command: "openForm" },
        { label: "$(pulse) Check System", description: "Why does something not work?", command: "checkSystem" },
        { label: "$(output) Show Log", command: "showLog" },
      ], { placeHolder: "WinSpace" });
      if (picked) await vscode.commands.executeCommand(`winspace.${picked.command}`);
    },
  };
  context.subscriptions.push(
    log, status, terminals, current, browser, explorer, registerDiagnostics(rules),
    vscode.window.registerCustomEditorProvider(FORM, form),
    vscode.tasks.registerTaskProvider(TASK_TYPE, tasks),
    registerAssist(http, rules, (text) => log.info(text)),
    ...Object.entries(commands).map(([name, action]) => vscode.commands.registerCommand(`winspace.${name}`, async (entry?: Entry | vscode.Uri) => {
      try {
        // Buttons of an editor send its file; the commands look at the active editor themselves
        return await action(entry instanceof vscode.Uri ? undefined : entry);
      } catch (e) {
        if (!(e instanceof WinSpaceError)) throw e;
        log.error(`${e.code}: ${e.message}`);
        void vscode.window.showErrorMessage(`WinSpace: ${e.message}`);
        return undefined;
      }
    })),
    checkChanged, viewChanged,
    vscode.workspace.registerTextDocumentContentProvider(COMPANY, {
      onDidChange: viewChanged.event,
      // Without a text, VS Code has opened the editor again after a restart
      provideTextDocumentContent: async (uri) => viewed.get(uri.path) ?? (await rules.read().then(() => company.read(path.posix.basename(uri.path, ".yaml")))).text,
    }),
    vscode.workspace.registerTextDocumentContentProvider(CHECK.scheme, { onDidChange: checkChanged.event, provideTextDocumentContent: () => checkText }),
    vscode.window.registerTerminalProfileProvider("winspace.terminal", {
      provideTerminalProfile: async () => {
        const prepared = await (await current.pick())?.use();
        return prepared && terminals.profile(prepared);
      },
    }),
  );
  const orphans = terminals.closeForeign();
  if (orphans > 0) log.info(`${orphans} terminals of a space without owner were closed`);
  void cleanLeftovers(root).then(
    ({ removed, left }) => {
      if (removed.length + left.length > 0) log.info(`Leftovers: ${removed.length} removed, ${left.length} still in use`);
    },
    (e: unknown) => log.warn(`Leftovers could not be removed: ${String(e)}`),
  );
  // For the editor and the search; every start reads the rules itself
  rules.read().then((r) => log.info(`Rules of the company: ${describeRules(r)}`), (e: unknown) => log.error(String(e)));
  void current.refresh();
  // Only for the tests. Every other extension can read this, and logins are within reach of it
  return context.extensionMode === vscode.ExtensionMode.Production ? undefined : { projects: current, browser, tests: explorer, modules, form, logins, tasks };
}

const isCompany = (entry?: Entry): boolean => entry?.kind === "template" && entry.company !== undefined;

/** VS Code waits only a few seconds. What is not finished then is removed at the next start. */
export async function deactivate(): Promise<void> {
  await Promise.all([projects?.stopAll(), tests?.stopAll()]);
}

/** In the file explorer of Windows, or in a new window if this one runs on another computer. */
async function openTemplates(root: string): Promise<void> {
  const folder = vscode.Uri.file(templateFolder(root));
  await fs.mkdir(folder.fsPath, { recursive: true });
  if (vscode.env.remoteName === undefined) await vscode.commands.executeCommand("revealFileInOS", folder);
  else await vscode.commands.executeCommand("vscode.openFolder", folder, { forceNewWindow: true });
}

async function openFolder(entry: Entry | undefined, forceNewWindow: boolean): Promise<void> {
  if (entry?.kind !== "known") return;
  const { path: folder } = entry.known;
  if (!(await fs.stat(folder).then((s) => s.isDirectory(), () => false))) {
    void vscode.window.showWarningMessage(`WinSpace: ${folder} does not exist any more. You can remove it from the list.`);
    return;
  }
  await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(folder), { forceNewWindow });
}

function showStatus(item: vscode.StatusBarItem, { all }: Projects): void {
  if (all.length === 0) return item.hide();
  // The active profiles; spaces of other profiles only appear in the tooltip
  const states = all.flatMap((p) => p.profiles.map((profile) => {
    const { state } = p.session(profile);
    return { name: `${p.folder.name}, ${profileLabel(profile)}`, profile, active: profile === p.active, kind: state.kind, ...describeState(state) };
  }));
  // With several projects the most urgent state decides about the icon
  const urgent = ["failed", "creating", "disposing", "outdated", "ready", "none"];
  const [first] = states.filter((s) => s.active).sort((a, b) => urgent.indexOf(a.kind) - urgent.indexOf(b.kind));
  const profile = all.length === 1 && first && first.profile !== BASE ? ` ${first.profile}` : "";
  item.text = `$(${first?.icon ?? "package"}) WinSpace${profile}${first?.kind === "creating" ? `: ${first.text}` : ""}`;
  item.tooltip = states.filter((s) => s.active || s.kind !== "none").map((s) => `${s.name}: ${s.text}`).join("\n");
  item.backgroundColor = first?.kind === "failed" ? new vscode.ThemeColor("statusBarItem.errorBackground") : first?.kind === "outdated" ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined;
  item.show();
}

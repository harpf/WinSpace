import { homedir } from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { deleteAllArchives } from "../core/delete.ts";
import { HttpClient } from "../core/http.ts";
import { cleanLeftovers } from "../core/space.ts";
import { registerDiagnostics } from "./diagnostics.ts";
import { describeState, Projects } from "./projects.ts";
import { Terminals } from "./terminals.ts";

let projects: Projects | undefined;

/** For the integration test. */
export interface Api {
  projects: Projects;
}

export function activate(context: vscode.ExtensionContext): Api {
  const log = vscode.window.createOutputChannel("WinSpace", { log: true });
  const settings = vscode.workspace.getConfiguration("winspace");
  const root = settings.get<string>("root") || path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), ".local", "share"), "winspace");
  log.info(`WinSpace ${(context.extension.packageJSON as { version: string }).version} on ${process.platform} ${process.arch}, folder ${root}`);

  const status = vscode.window.createStatusBarItem("winspace.status", vscode.StatusBarAlignment.Left);
  status.name = "WinSpace";
  status.command = "winspace.menu";
  const terminals = new Terminals(path.join(context.extensionPath, "scripts"));
  const current = (projects = new Projects({
    root, terminals, log,
    scripts: path.join(context.extensionPath, "scripts"),
    http: new HttpClient({ allowHttpFor: settings.get<string[]>("allowHttpFor") ?? [] }),
  }, () => {
    void vscode.commands.executeCommand("setContext", "winspace.active", current.all.length > 0);
    showStatus(status, current);
  }));

  const openTerminal = async () => {
    const project = await current.pick();
    const prepared = await project?.use();
    if (!project || !prepared) return;
    const choice = await vscode.window.showQuickPick(terminals.choices(prepared).map((c) => ({ label: c === "cmd" ? "cmd" : `PowerShell ${c}`, c })), { placeHolder: "Which shell?" });
    // The space may have been renewed while the list was open
    const latest = project.session.prepared;
    if (choice && latest) project.openTerminal(latest, choice.c);
  };
  const commands: Record<string, () => unknown> = {
    showLog: () => log.show(),
    start: async () => (await current.pick())?.use(),
    renew: async () => (await current.pick())?.renew(),
    stop: async () => (await current.pick())?.stop(),
    terminal: openTerminal,
    deleteArchives: async () => {
      const { deleted, left } = await deleteAllArchives(root);
      void vscode.window.showInformationMessage(`WinSpace: ${deleted} archives deleted${left > 0 ? `, ${left} are in use` : ""}. They are loaded again when needed.`);
    },
    menu: async () => {
      const picked = await vscode.window.showQuickPick([
        { label: "$(terminal) Open Terminal", command: "terminal" },
        { label: "$(refresh) Renew Space", description: "Replaces it with an empty one", command: "renew" },
        { label: "$(stop-circle) End Space", command: "stop" },
        { label: "$(output) Show Log", command: "showLog" },
      ], { placeHolder: "WinSpace" });
      if (picked) await vscode.commands.executeCommand(`winspace.${picked.command}`);
    },
  };
  context.subscriptions.push(
    log, status, terminals, current, registerDiagnostics(),
    ...Object.entries(commands).map(([name, action]) => vscode.commands.registerCommand(`winspace.${name}`, action)),
    vscode.window.registerTerminalProfileProvider("winspace.terminal", {
      provideTerminalProfile: async () => {
        const prepared = await (await current.pick())?.use();
        return prepared && terminals.profile(prepared);
      },
    }),
  );
  void cleanLeftovers(root).then(
    ({ removed, left }) => {
      if (removed.length + left.length > 0) log.info(`Leftovers: ${removed.length} removed, ${left.length} still in use`);
    },
    (e: unknown) => log.warn(`Leftovers could not be removed: ${String(e)}`),
  );
  current.refresh();
  return { projects: current };
}

/** VS Code waits only a few seconds. What is not finished then is removed at the next start. */
export async function deactivate(): Promise<void> {
  await projects?.stopAll();
}

function showStatus(item: vscode.StatusBarItem, { all }: Projects): void {
  if (all.length === 0) return item.hide();
  const states = all.map((p) => ({ name: p.folder.name, kind: p.session.state.kind, ...describeState(p.session.state) }));
  // With several projects the most urgent state decides about the icon
  const urgent = ["failed", "creating", "disposing", "outdated", "ready", "none"];
  const [first] = [...states].sort((a, b) => urgent.indexOf(a.kind) - urgent.indexOf(b.kind));
  item.text = `$(${first?.icon ?? "package"}) WinSpace${first?.kind === "creating" ? `: ${first.text}` : ""}`;
  item.tooltip = states.map((s) => `${s.name}: ${s.text}`).join("\n");
  item.backgroundColor = first?.kind === "failed" ? new vscode.ThemeColor("statusBarItem.errorBackground") : first?.kind === "outdated" ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined;
  item.show();
}

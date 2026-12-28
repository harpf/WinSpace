import * as vscode from "vscode";
import type { Config } from "../core/config.ts";
import { runTask } from "../core/tasks.ts";
import { profileFile } from "../core/profiles.ts";
import type { Project, Projects } from "./projects.ts";

export const TASK_TYPE = "winspace";

interface Definition extends vscode.TaskDefinition {
  task: string;
  /** Without it, the profile that is active when the task starts. */
  profile?: string;
}

const GROUPS: Record<string, vscode.TaskGroup> = { build: vscode.TaskGroup.Build, test: vscode.TaskGroup.Test, clean: vscode.TaskGroup.Clean, rebuild: vscode.TaskGroup.Rebuild };

/**
 * Offers the entries under "tasks". They run in a terminal of WinSpace, because VS Code adds
 * the variables of the computer to tasks that it starts itself (decision 8).
 */
export class Tasks implements vscode.TaskProvider {
  readonly #projects: () => Projects;

  constructor(projects: () => Projects) {
    this.#projects = projects;
  }

  async provideTasks(): Promise<vscode.Task[]> {
    const all = await Promise.all(this.#projects().all.map(async (project) => {
      // Errors in the file are marked in the editor
      const config = await configOf(project, project.active);
      return Object.keys(config?.tasks ?? {}).map((task) => this.create(project, task));
    }));
    return all.flat();
  }

  /** For entries in tasks.json, for example with a "problemMatcher". */
  resolveTask(task: vscode.Task): vscode.Task | undefined {
    const { task: name, profile } = task.definition as Partial<Definition>;
    if (typeof name !== "string") return undefined;
    const { scope } = task;
    const folder = typeof scope === "object" ? scope.uri.toString() : undefined;
    const { all } = this.#projects();
    const project = folder === undefined ? all[0] : all.find((p) => p.folder.uri.toString() === folder);
    // VS Code requires the same definition object
    return project && this.create(project, name, typeof profile === "string" ? profile : undefined, task.definition as Definition);
  }

  create(project: Project, name: string, profile?: string, definition: Definition = { type: TASK_TYPE, task: name, ...(profile !== undefined && { profile }) }): vscode.Task {
    const task = new vscode.Task(definition, project.folder, name, "WinSpace", new vscode.CustomExecution(() => Promise.resolve(new TaskTerminal(project, name, profile))));
    const group = GROUPS[name.toLowerCase()];
    if (group) task.group = group;
    return task;
  }

  /** Lets the user choose a task and starts it. */
  async choose(project: Project, profile: string): Promise<void> {
    const tasks = Object.entries((await configOf(project, profile))?.tasks ?? {});
    if (tasks.length === 0) return void vscode.window.showInformationMessage(`WinSpace: there is nothing under "tasks" in ${profileFile(profile)}.`);
    const picked = await vscode.window.showQuickPick(tasks.map(([label, command]) => ({ label, description: command })), { placeHolder: "Run which task in the space?" });
    if (picked) await vscode.tasks.executeTask(this.create(project, picked.label, profile));
  }
}

const configOf = async (project: Project, profile: string): Promise<Config | undefined> => (await project.config(profile).catch(() => undefined))?.config;

/** Terminal of one run. Shows output, takes no input except Ctrl+C. */
export class TaskTerminal implements vscode.Pseudoterminal {
  readonly #written = new vscode.EventEmitter<string>();
  readonly #closed = new vscode.EventEmitter<number>();
  readonly #control = new AbortController();
  readonly #project: Project;
  readonly #name: string;
  readonly #profile: string | undefined;
  #done = false;
  readonly onDidWrite = this.#written.event;
  readonly onDidClose = this.#closed.event;

  constructor(project: Project, name: string, profile?: string) {
    this.#project = project;
    this.#name = name;
    this.#profile = profile;
  }

  open(): void {
    void this.#run().then((code) => this.#end(code), (e: unknown) => {
      this.#say(this.#control.signal.aborted ? "Cancelled" : e instanceof Error ? e.message : String(e));
      this.#end(this.#control.signal.aborted ? 130 : 1);
    });
  }

  /** The user has closed the terminal or ended the task. */
  close(): void {
    this.#done = true;
    this.#control.abort(new Error("Cancelled"));
  }

  handleInput(data: string): void {
    if (data.includes("\x03")) this.#control.abort(new Error("Cancelled"));
  }

  #say(text: string): void {
    if (!this.#done) this.#written.fire(`\x1b[2m${text.replace(/\r?\n/g, "\r\n")}\x1b[0m\r\n`);
  }

  #end(code: number): void {
    if (this.#done) return;
    this.#done = true;
    this.#closed.fire(code);
  }

  async #run(): Promise<number> {
    const { signal } = this.#control;
    const profile = this.#profile ?? this.#project.active;
    // From the file, so that a new task does not need a new space
    const { config, problems } = await this.#project.config(profile);
    if (!config) throw new Error(`${profileFile(profile)}, line ${(problems[0]?.start.line ?? 0) + 1}: ${problems[0]?.message ?? "not valid"}`);
    const command = Object.hasOwn(config.tasks, this.#name) ? config.tasks[this.#name] : undefined;
    if (command === undefined) throw new Error(`There is no task "${this.#name}" in ${profileFile(profile)}.`);

    const session = this.#project.session(profile);
    if (!session.prepared) this.#say("Starting the space ...");
    const prepared = await cancellable(this.#project.use(profile), signal);
    if (!prepared) throw new Error("There is no space for this task. \"WinSpace: Show Log\" tells why.");
    if (session.state.kind === "outdated") this.#say("winspace.yaml has changed. The space still has the state of its start.");
    this.#say(`> ${command}`);
    return runTask(prepared.space, this.#project.folder.uri.fsPath, command, { signal, write: (text) => {
      if (!this.#done) this.#written.fire(text);
    } });
  }
}

/** Stops waiting, but lets the start of the space go on: others may need it too. */
function cancellable<T>(action: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason as Error);
    if (signal.aborted) return cancel();
    signal.addEventListener("abort", cancel, { once: true });
    void action.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

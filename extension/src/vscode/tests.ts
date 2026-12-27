import * as path from "node:path";
import * as vscode from "vscode";
import { mergeCoverage, type CoveredFile } from "../core/coverage.ts";
import { WinSpaceError } from "../core/errors.ts";
import { describeModules, outsideWarning } from "../core/loadedModules.ts";
import { combinationsOf } from "../core/matrix.ts";
import { runPester, type TestReport } from "../core/pester.ts";
import { BASE } from "../core/profiles.ts";
import { CancelledError } from "../core/session.ts";
import type { Project, ProjectContext, Projects } from "./projects.ts";

/** One combination of versions in a project, normally just a version of PowerShell. Its children are files, their children tests. */
interface Root {
  project: Project;
  profile: string;
  version: string;
}

const samePath = (a: string, b: string) => path.relative(a, b) === "";

const statements = (file: CoveredFile | undefined): vscode.StatementCoverage[] =>
  (file?.commands ?? []).map((c) => new vscode.StatementCoverage(c.hits, new vscode.Range(c.line - 1, c.column - 1, c.endLine - 1, c.endColumn - 1)));

/** Pester in the Test Explorer. Each run and version gets a space of its own. */
export class TestExplorer implements vscode.Disposable {
  readonly controller = vscode.tests.createTestController("winspace", "WinSpace");
  readonly #context: ProjectContext;
  readonly #projects: () => Projects;
  readonly #roots = new WeakMap<vscode.TestItem, Root>();
  readonly #covered = new WeakMap<vscode.FileCoverage, CoveredFile>();
  readonly #running = new Map<AbortController, Promise<unknown>>();
  readonly #disposables: vscode.Disposable[] = [];
  #refreshing: Promise<void> = Promise.resolve();
  #timer: NodeJS.Timeout | undefined;

  constructor(context: ProjectContext, projects: () => Projects) {
    this.#context = context;
    this.#projects = projects;
    this.controller.refreshHandler = () => this.refresh();
    this.controller.createRunProfile("Run in a Fresh Space", vscode.TestRunProfileKind.Run, (request, token) => this.run(request, token), true);
    const coverage = this.controller.createRunProfile("Run in a Fresh Space with Coverage", vscode.TestRunProfileKind.Coverage, (request, token) => this.run(request, token, true), true);
    coverage.loadDetailedCoverage = (_run, file) => Promise.resolve(statements(this.#covered.get(file)));
    const watcher = vscode.workspace.createFileSystemWatcher("**/*.[tT]ests.ps1", false, true, false);
    this.#disposables.push(this.controller, watcher, watcher.onDidCreate(() => this.refreshSoon()), watcher.onDidDelete(() => this.refreshSoon()));
  }

  /** A start changes its state many times, but the tests need only one look. */
  refreshSoon(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.refresh(), 300);
  }

  refresh(): Promise<void> {
    return (this.#refreshing = this.#refreshing.then(() => this.#refresh()).catch((e: unknown) => this.#context.log.error(`Tests cannot be listed: ${String(e)}`)));
  }

  async #refresh(): Promise<void> {
    const roots: vscode.TestItem[] = [];
    const { all } = this.#projects();
    for (const project of all) {
      const profile = project.active;
      const { config } = await project.config(profile).catch(() => ({ config: undefined }));
      if (!config || config.tools.powershell.length === 0) continue;
      const folder = path.join(project.folder.uri.fsPath, config.powershell.tests ?? "");
      const files = (await vscode.workspace.findFiles(new vscode.RelativePattern(vscode.Uri.file(folder), "**/*.[tT]ests.ps1"), "**/{node_modules,.git,.venv}/**")).sort((a, b) => a.fsPath.localeCompare(b.fsPath));
      if (files.length === 0) continue;
      for (const { id: version, label } of combinationsOf(config)) {
        const id = `${project.folder.uri.toString()}|${profile}|${version}`;
        const item = this.controller.items.get(id) ?? this.controller.createTestItem(id, label);
        item.description = [all.length > 1 ? project.folder.name : "", profile === BASE ? "" : profile].filter(Boolean).join(", ");
        this.#roots.set(item, { project, profile, version });
        // Existing entries stay, so that their results stay visible
        item.children.replace(files.map((uri) => item.children.get(uri.toString()) ?? this.controller.createTestItem(uri.toString(), path.relative(folder, uri.fsPath), uri)));
        roots.push(item);
      }
    }
    this.controller.items.replace(roots);
  }

  /** Runs what was selected. Pester runs whole files, so a single test brings its file along. */
  async run(request: vscode.TestRunRequest, token: vscode.CancellationToken, coverage = false): Promise<void> {
    const covered: CoveredFile[][] = [];
    const groups = new Map<vscode.TestItem, Set<vscode.TestItem>>();
    const excluded = new Set(request.exclude);
    const add = (item: vscode.TestItem): void => {
      if (excluded.has(item)) return;
      if (this.#roots.has(item)) return item.children.forEach(add);
      if (!item.parent) return;
      if (!this.#roots.has(item.parent)) return add(item.parent);
      groups.set(item.parent, (groups.get(item.parent) ?? new Set()).add(item));
    };
    if (request.include) request.include.forEach(add);
    else this.controller.items.forEach(add);

    const testRun = this.controller.createTestRun(request);
    const control = new AbortController();
    const cancel = token.onCancellationRequested(() => control.abort(new CancelledError()));
    const work = (async () => {
      for (const files of groups.values()) for (const f of files) testRun.enqueued(f);
      // One after the other, because tests may write to the project folder
      for (const [root, files] of groups) {
        if (control.signal.aborted) for (const f of files) testRun.skipped(f);
        else await this.#runFiles(testRun, root, [...files], control.signal, coverage ? covered : undefined);
      }
      // All versions together: VS Code shows only one result for a file
      for (const file of mergeCoverage(covered)) {
        const shown = vscode.FileCoverage.fromDetails(vscode.Uri.file(file.file), statements(file));
        this.#covered.set(shown, file);
        testRun.addCoverage(shown);
      }
    })();
    this.#running.set(control, work);
    try {
      await work;
    } finally {
      this.#running.delete(control);
      cancel.dispose();
      testRun.end();
    }
  }

  async #runFiles(testRun: vscode.TestRun, root: vscode.TestItem, files: vscode.TestItem[], signal: AbortSignal, covered?: CoveredFile[][]): Promise<void> {
    const meta = this.#roots.get(root);
    if (!meta) return;
    const { project, profile, version } = meta;
    const { log } = this.#context;
    const name = `[${project.folder.name}, tests in ${version}]`;
    const print = (text: string) => testRun.appendOutput(text.replace(/\r?\n/g, "\r\n"));
    for (const f of files) testRun.started(f);
    print(`\nPowerShell ${version}${profile === BASE ? "" : `, profile ${profile}`}\n`);
    try {
      const report = await runPester({
        ...this.#context, readRules: () => this.#context.rules.read(), project: project.folder.uri.fsPath, profile, version, log: (text) => log.info(`${name} ${text}`),
        coverage: covered !== undefined,
        files: files.flatMap((f) => (f.uri ? [f.uri.fsPath] : [])),
      }, { signal, onOutput: print, onStep: (step) => print(`${step} ...\n`) });
      if (report.coverage) covered?.push(report.coverage);
      for (const line of describeModules(report.modules)) log.info(`${name} ${line}`);
      const warning = outsideWarning(report.modules);
      if (warning !== undefined) {
        log.warn(`${name} ${warning}`);
        print(`\nWarning: ${warning}\n`);
      }
      for (const f of files) this.#show(testRun, f, report);
    } catch (e) {
      if (signal.aborted) {
        for (const f of files) testRun.skipped(f);
        print("\nCancelled\n");
        return;
      }
      const text = e instanceof Error ? e.message : String(e);
      log.error(`${name} ${e instanceof WinSpaceError ? `${e.code}: ` : ""}${text}`);
      print(`\n${text}\n`);
      for (const f of files) testRun.errored(f, new vscode.TestMessage(text));
    }
  }

  #show(testRun: vscode.TestRun, file: vscode.TestItem, report: TestReport): void {
    const { uri } = file;
    if (!uri) return;
    const counts = new Map<string, number>();
    const items: vscode.TestItem[] = [];
    const results: (() => void)[] = [];
    let failed = false;
    for (const t of report.tests.filter((r) => samePath(r.file, uri.fsPath))) {
      // Test cases can have the same name
      const n = (counts.get(t.name) ?? 0) + 1;
      counts.set(t.name, n);
      const id = `${t.name}|${n}`;
      const item = file.children.get(id) ?? this.controller.createTestItem(id, n > 1 ? `${t.name} (${n})` : t.name, uri);
      item.range = new vscode.Range(t.line - 1, 0, t.line - 1, 0);
      items.push(item);
      results.push(() => {
        if (t.result === "passed") testRun.passed(item, t.milliseconds);
        else if (t.result === "skipped") testRun.skipped(item);
        else {
          failed = true;
          const message = new vscode.TestMessage(t.message ?? "Failed");
          message.location = new vscode.Location(uri, new vscode.Position((t.failedAt ?? t.line) - 1, 0));
          testRun.failed(item, message, t.milliseconds);
        }
      });
    }
    // The items must be in the tree before they get a result
    file.children.replace(items);
    for (const show of results) show();
    const errors = report.errors.filter((e) => samePath(e.file, uri.fsPath));
    if (errors.length > 0) testRun.errored(file, errors.map((e) => new vscode.TestMessage(e.message)));
    else if (items.length === 0) testRun.skipped(file);
    else if (!failed) testRun.passed(file);
  }

  async runAll(): Promise<void> {
    await this.refresh();
    if (this.controller.items.size === 0) {
      void vscode.window.showInformationMessage("WinSpace: no *.Tests.ps1 files were found, or no version of PowerShell is configured.");
      return;
    }
    void vscode.commands.executeCommand("workbench.panel.testResults.view.focus").then(undefined, () => undefined);
    const source = new vscode.CancellationTokenSource();
    try {
      await this.run(new vscode.TestRunRequest(), source.token);
    } finally {
      source.dispose();
    }
  }

  /** Cancels all runs and waits until their spaces are gone. */
  async stopAll(): Promise<void> {
    for (const control of this.#running.keys()) control.abort(new CancelledError());
    await Promise.allSettled(this.#running.values());
  }

  dispose(): void {
    clearTimeout(this.#timer);
    for (const d of this.#disposables) d.dispose();
  }
}

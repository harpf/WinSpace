import * as path from "node:path";
import * as vscode from "vscode";
import { isSpaceName } from "../core/delete.ts";
import type { Prepared } from "../core/prepare.ts";
import { enterSpaceArguments, type ScriptFolder, type Shell } from "../core/powershell.ts";
import type { Space } from "../core/space.ts";

/** "cmd" or a version of PowerShell from winspace.yaml. */
export type ShellChoice = string;

const spaceOf = (terminal: vscode.Terminal) => (terminal.creationOptions as vscode.TerminalOptions).env?.WINSPACE ?? undefined;

/** Opens terminals in spaces and closes them together with their space. */
export class Terminals implements vscode.Disposable {
  readonly #scripts: ScriptFolder;
  readonly #open = new Map<vscode.Terminal, { space: Space; choice: ShellChoice; pid?: number }>();
  /** Terminals that VS Code creates from the profile; found by their variable WINSPACE. */
  readonly #expected = new Map<string, { space: Space; choice: ShellChoice }>();
  readonly #disposables: vscode.Disposable[];

  constructor(scripts: ScriptFolder) {
    this.#scripts = scripts;
    this.#disposables = [vscode.window.onDidOpenTerminal((terminal) => {
      const folder = spaceOf(terminal) ?? "";
      // The second case is a terminal that the user has split
      const entry = this.#expected.get(folder) ?? [...this.#open.values()].find((e) => e.space.paths.root === folder);
      if (entry && !this.#open.has(terminal)) this.#adopt(terminal, entry.space, entry.choice);
    }), vscode.window.onDidCloseTerminal((terminal) => {
      const entry = this.#open.get(terminal);
      if (entry?.pid !== undefined) entry.space.untrackWhenEnded(entry.pid);
      this.#open.delete(terminal);
    })];
  }

  /**
   * After a crash of the extension, VS Code keeps its terminals. They belong to a space that
   * nobody manages any more, and keep its files in use. Only sees terminals of this window.
   */
  closeForeign(): number {
    const foreign = vscode.window.terminals.filter((t) => !this.#open.has(t) && isSpaceName(path.basename(spaceOf(t) ?? "")));
    for (const t of foreign) t.dispose();
    return foreign.length;
  }

  choices(prepared: Prepared): ShellChoice[] {
    // PowerShell 7 first, it starts faster
    return [...prepared.shells.map((s) => s.version).sort().reverse(), "cmd"];
  }

  options(prepared: Prepared, choice: ShellChoice): vscode.TerminalOptions {
    const { space, config, profile } = prepared;
    const label = profile === "" ? "" : `${profile} `;
    const shell = prepared.shells.find((s) => s.version === choice);
    return {
      name: `Space ${label}${shell ? `PS ${choice}` : "cmd"}`,
      cwd: space.project,
      strictEnv: true, // nothing from the computer is added
      isTransient: true, // a space does not survive the window either
      iconPath: new vscode.ThemeIcon("package"),
      ...(shell ? this.#powerShell(prepared, shell) : {
        shellPath: path.join(space.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"),
        shellArgs: ["/d"],
        env: { ...space.env, PROMPT: `[Space ${label}${config.name}] $P$G` },
      }),
    };
  }

  #powerShell({ space, config, profile }: Prepared, shell: Shell): vscode.TerminalOptions {
    const module = config.powershell.module;
    return {
      shellPath: shell.file,
      shellArgs: enterSpaceArguments(space, shell, this.#scripts, { interactive: true, label: profile, ...(module !== undefined && { module: path.join(space.project, module) }) }),
      env: { ...space.env },
    };
  }

  /** For the list of terminal profiles in VS Code. */
  profile(prepared: Prepared): vscode.TerminalProfile {
    const choice = this.choices(prepared)[0] ?? "cmd";
    this.#expected.set(prepared.space.paths.root, { space: prepared.space, choice });
    return new vscode.TerminalProfile(this.options(prepared, choice));
  }

  show(prepared: Prepared, choice: ShellChoice): vscode.Terminal {
    const terminal = vscode.window.createTerminal(this.options(prepared, choice));
    this.#adopt(terminal, prepared.space, choice);
    terminal.show();
    return terminal;
  }

  /** Ends the terminal with the space. */
  #adopt(terminal: vscode.Terminal, space: Space, choice: ShellChoice): void {
    this.#open.set(terminal, { space, choice });
    void terminal.processId.then((pid) => {
      const entry = this.#open.get(terminal);
      if (pid === undefined || !entry || space.disposed) return;
      entry.pid = pid;
      space.track(pid);
    });
  }

  /** Shows the newest terminal of the space, if there is one. */
  focus(space: Space): boolean {
    const terminal = [...this.#open].filter(([, e]) => e.space === space).at(-1)?.[0];
    terminal?.show();
    return terminal !== undefined;
  }

  /** Closes all terminals of a space. Returns what was open, so that it can be opened again. */
  close(space: Space): ShellChoice[] {
    this.#expected.delete(space.paths.root);
    const entries = [...this.#open].filter(([, e]) => e.space === space);
    for (const [terminal] of entries) {
      this.#open.delete(terminal);
      terminal.dispose();
    }
    return entries.map(([, e]) => e.choice);
  }

  dispose(): void {
    for (const d of this.#disposables) d.dispose();
  }
}

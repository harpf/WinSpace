import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import { homedir } from "node:os";
import * as path from "node:path";
import type { Readable } from "node:stream";
import type { Config } from "../core/config.ts";
import { mergeCoverage, missedLines, summarize, toCobertura, type CoveredFile } from "../core/coverage.ts";
import { WinSpaceError } from "../core/errors.ts";
import { HttpClient } from "../core/http.ts";
import { onEndRequest, requestEnd } from "../core/inventory.ts";
import { toJUnit } from "../core/junit.ts";
import { callKept, isKept, listKept, type KeptRequest } from "../core/kept.ts";
import { Logins, type Login } from "../core/logins.ts";
import { combinationsOf } from "../core/matrix.ts";
import { describeModules, outsideWarning, type LoadedModule } from "../core/loadedModules.ts";
import { runPester, type TestReport } from "../core/pester.ts";
import { callScript, commandArguments } from "../core/powershell.ts";
import { prepareSpace, readConfig, unsupported, type Prepared, type PrepareInput } from "../core/prepare.ts";
import { findProgram, run, type Command } from "../core/processes.ts";
import { isProfileName, loadConfig, profileFile } from "../core/profiles.ts";
import { checkRules, CompanyRules, type Rules } from "../core/rules.ts";
import { cleanLeftovers } from "../core/space.ts";
import { findTests, isTestFile } from "../core/testFiles.ts";
import { start } from "./start.ts";
import { parseArguments, UsageError, type Options } from "./arguments.ts";

export interface Io {
  cwd: string;
  /** Results. Messages about the progress go to "err", so that a result can be read by programs. */
  out: (text: string | Buffer) => void;
  err: (text: string | Buffer) => void;
  /** Input for programs in a kept space, undefined for a terminal. Asked for only then. */
  stdin?: () => Readable | undefined;
  /** The file of the command line, which "start" runs in the background. */
  self: string;
  signal: AbortSignal;
  scripts: string;
  version: string;
  /** Default: the variables of this process. */
  env?: NodeJS.ProcessEnv;
  /** Default: from the registry. */
  readRules?: () => Promise<Rules>;
}

/** Not 1 or 2, because "run" and "exec" return the code of the program. Docker does the same. */
export const FAILED = 125;
export const CANCELLED = 130;

export const HELP = `Usage: winspace <command> [options]

Commands
  check                       Checks winspace.yaml and the rules of the company
  test [file or folder ...]   Runs Pester tests, each version of PowerShell in a fresh space
  run <script.ps1> [args]     Runs a PowerShell script in a fresh space
  run -c <text>               Runs PowerShell commands in a fresh space
  exec -- <program> [args]    Runs any program in a fresh space
  start                       Creates a space for several calls and prints its ID
  run, exec --space <id> ...  Runs in this space instead of a fresh one
  list                        Shows the spaces that "start" has created
  end <id>                    Ends such a space

Options, before the script or program
  --project <folder>          Folder with winspace.yaml. Default: the current folder
  --profile <name>            Uses winspace.<name>.yaml
  --powershell <version>      Only with test and run: one version of winspace.yaml or its test matrix
  --locked                    Not with check: loads only what the lock file names, and does not change it
  --json                      Only with check, test, start and list: the result as JSON
  --junit <file>              Only with test: also writes the result for CI servers
  --coverage <file>           Only with test: which commands of the module were executed, as Cobertura
  --login <address>=<name>    Not with check: login for a repository from the environment variable
                              <name>, which contains user:token. Can be repeated
  --idle <minutes>            Only with start: the space ends after this time without a call. Default: 30
  --root <folder>             Folder for spaces and downloads
  --allow-http <host>         Allows this host without HTTPS. Can be repeated
  --quiet                     No messages about the progress
  --help, --version

Exit codes: 0 success, 1 failed tests or an invalid configuration, 125 WinSpace could not do it, 130 cancelled.
"run" and "exec" otherwise return the code of the script or program.
A space is not a security sandbox: programs in it have your rights.
`;

interface TestRun extends TestReport {
  /** For people, for example "PowerShell 5.1, dbatools 2.1.0". */
  label: string;
  powershell: string;
  /** Versions of the modules in the test matrix. */
  matrix?: Record<string, string>;
  ok: boolean;
  modules: LoadedModule[];
}

export async function main(args: string[], io: Io): Promise<number> {
  if (args.length === 0 || ["--help", "-h", "help"].includes(args[0] ?? "")) {
    io.out(HELP);
    return args.length === 0 ? FAILED : 0;
  }
  if (args[0] === "--version") {
    io.out(`${io.version}\n`);
    return 0;
  }
  let options: Options;
  try {
    options = parseArguments(args);
    if (options.profile !== "" && !isProfileName(options.profile)) throw new UsageError(`"${options.profile}" is not the name of a profile.`);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    io.err(`${e.message} "winspace --help" shows all commands.\n`);
    return FAILED;
  }
  const runs: TestRun[] = [];
  try {
    return await execute(options, io, runs);
  } catch (e) {
    const cancelled = io.signal.aborted;
    const code = e instanceof WinSpaceError ? e.code : undefined;
    const message = cancelled ? "Cancelled" : (e instanceof Error ? e.message : String(e)) + (code === "REPOSITORY_LOGIN" ? " On the command line, a login is given with --login." : "");
    const details = e instanceof WinSpaceError && !cancelled ? e.details : undefined;
    if (options.json) io.out(json({ ok: false, ...(options.command === "test" && { runs }), error: { code: cancelled ? "CANCELLED" : code ?? "UNKNOWN", message, ...(details !== undefined && { details }) } }));
    // Otherwise it was already shown while the command ran
    if (details !== undefined && options.quiet) io.err(`${details}\n`);
    io.err(`${code ? `${code}: ` : ""}${message}\n`);
    return cancelled ? CANCELLED : FAILED;
  }
}

/** "version" changes only if programs that read the result have to change. */
export const json = (result: object) => `${JSON.stringify({ version: 1, ...result }, null, 2)}\n`;

export const rootOf = ({ root }: Options, { cwd }: Io) => (root === undefined ? path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), ".local", "share"), "winspace") : path.resolve(cwd, root));

/** Commands for spaces that already exist. */
async function kept(options: Options, io: Io): Promise<number> {
  const root = rootOf(options, io);
  if (options.command === "list") {
    const spaces = await listKept(root);
    if (options.json) io.out(json({ spaces }));
    else io.out(spaces.length === 0 ? "There are no kept spaces.\n" : spaces.map((s) => `${s.id}  ${s.project}${s.profile === "" ? "" : `, ${s.profile}`}, last used ${new Date(s.lastUse).toLocaleString()}, ends after ${s.idleMinutes} minutes without a call\n`).join(""));
    return 0;
  }
  if (options.command === "end") {
    const [id = ""] = options.rest;
    if (!(await isKept(root, id))) throw new WinSpaceError("SPACE_NOT_FOUND", `There is no kept space ${id}. "winspace list" shows all of them.`);
    if (!(await requestEnd(root, id))) throw new WinSpaceError("SPACE_BUSY", `The space ${id} does not react.`);
    return 0;
  }
  const request: KeptRequest = {
    ...(options.powershell !== undefined && { powershell: options.powershell }),
    ...(options.command === "exec" ? { program: options.rest }
      : options.text !== undefined ? { text: options.text }
      : { script: { file: await script(path.resolve(io.cwd, options.rest[0] ?? "")), args: options.rest.slice(1) } }),
  };
  const stdin = io.stdin?.();
  return callKept(root, options.space ?? "", request, {
    ...(stdin && { stdin }), stdout: io.out, stderr: io.err, signal: io.signal,
    note: (text) => {
      if (!options.quiet) io.err(`${text}\n`);
    },
  });
}

async function execute(options: Options, io: Io, runs: TestRun[]): Promise<number> {
  const { command, profile } = options;
  if (["list", "end"].includes(command) || options.space !== undefined) return kept(options, io);
  if (command === "start") return start(options, io);
  const project = path.resolve(io.cwd, options.project ?? "");
  const root = rootOf(options, io);
  const http = new HttpClient({ allowHttpFor: options.allowHttp });
  const rules = new CompanyRules(http, io.readRules);
  const say = (text: string) => {
    if (!options.quiet) io.err(`${text}\n`);
  };
  if (command === "check") return check(options, project, await rules.read(), io);
  if (options.logins.length > 0) http.logins = await loginsOf(options, project, io.env ?? process.env);
  const { signal } = io;
  await cleanLeftovers(root);
  const input: PrepareInput = { project, profile, root, scripts: io.scripts, http, readRules: () => rules.read(), log: say, locked: options.locked };
  const control = { signal, onStep: (step: string) => say(`${step} ...`) };
  if (command === "test") return test(options, input, control, io, runs, say);

  const config = await readConfig(project, profile);
  if (command === "run") versionFor(config, profile, options.powershell);
  const file = options.text === undefined && command === "run" ? await script(path.resolve(io.cwd, options.rest[0] ?? "")) : undefined;
  const prepared = await prepareSpace(input, control);
  const { space } = prepared;
  // Another window of WinSpace can ask to end the space, as with the spaces of VS Code
  const ended = new AbortController();
  const stop = onEndRequest(space.paths.root, () => ended.abort(new Error("Another window has ended the space.")));
  try {
    const start = await commandFor(prepared, input, {
      ...(options.powershell !== undefined && { powershell: options.powershell }),
      ...(command === "exec" ? { program: options.rest } : file === undefined ? { text: options.text ?? "" } : { script: { file, args: options.rest.slice(1) } }),
    });
    say(`Running ${file ?? (command === "run" ? "commands" : start.file)} ...`);
    return (await run(space, start, { inherit: true, signal: AbortSignal.any([signal, ended.signal]) })).code;
  } finally {
    stop();
    if (!(await space.dispose())) say("The space is still in use and will be deleted later");
  }
}

/** Logins count only for addresses that the caller names, never for whatever a project writes into winspace.yaml. */
export async function loginsOf({ logins, profile }: Options, project: string, env: NodeJS.ProcessEnv): Promise<Logins> {
  const { powershell } = await readConfig(project, profile);
  const known = new Map<string, Login>();
  for (const { address, variable } of logins) {
    // Otherwise a typing error would only show as a missing login
    if (!Object.values(powershell.repositories).includes(address)) throw new WinSpaceError("REPOSITORY_LOGIN", `${profileFile(profile)} names no repository with the address ${address}.`);
    const [, user, token] = /^([^:]*):(.+)$/s.exec((env[variable] ?? "").trim()) ?? [];
    if (user === undefined || token === undefined) throw new WinSpaceError("REPOSITORY_LOGIN", `The environment variable ${variable} is missing or does not contain user:token.`);
    known.set(address, { user, token });
  }
  return new Logins({ get: (address) => Promise.resolve(known.get(address)), store: () => Promise.resolve() }, () => Promise.resolve(undefined));
}

const notListed = (version: string | undefined, listed: string[], profile: string) =>
  new WinSpaceError("CONFIG_INVALID", version === undefined ? `${profileFile(profile)} names no version of PowerShell.` : `PowerShell ${version} is not listed in ${profileFile(profile)}. Listed: ${listed.join(", ") || "none"}.`);

async function check(options: Options, project: string, rules: Rules, io: Io): Promise<number> {
  const { config, problems } = await loadConfig(project, options.profile);
  const file = profileFile(options.profile);
  const found: { file: string; line?: number; column?: number; code?: string; message: string }[] = problems.map((p) => ({ file, line: p.start.line + 1, column: p.start.column + 1, message: p.message }));
  if (config) {
    try {
      checkRules(config, rules);
    } catch (e) {
      if (!(e instanceof WinSpaceError)) throw e;
      found.push({ file, code: e.code, message: e.message });
    }
    const missing = unsupported(config);
    if (missing.length > 0) found.push({ file, code: "NOT_SUPPORTED", message: `This version of WinSpace does not support: ${missing.join(", ")}.` });
  }
  if (options.json) io.out(json({ ok: found.length === 0, problems: found }));
  else io.out(found.length === 0 ? `${file} is valid.\n` : found.map((p) => `${p.file}${p.line === undefined ? "" : `:${p.line}:${p.column ?? 1}`}: ${p.message}\n`).join(""));
  return found.length === 0 ? 0 : 1;
}

async function test(options: Options, input: PrepareInput, control: { signal: AbortSignal; onStep: (step: string) => void }, io: Io, runs: TestRun[], say: (text: string) => void): Promise<number> {
  const { project, profile } = input;
  const config = await readConfig(project, profile);
  const { powershell } = config;
  const all = combinationsOf(config);
  const chosen = all.filter((c) => options.powershell === undefined || c.powershell === options.powershell);
  if (chosen.length === 0) throw notListed(options.powershell, [...new Set(all.map((c) => c.powershell))], profile);
  const files = await testFiles(options.rest.map((f) => path.resolve(io.cwd, f)), path.join(project, powershell.tests ?? ""));
  const covered: CoveredFile[][] = [];
  for (const { id, label, powershell: version, modules } of chosen) {
    say(label);
    const report = await runPester({ ...input, version: id, files, coverage: options.coverage !== undefined }, { ...control, onOutput: options.json ? (options.quiet ? () => undefined : io.err) : io.out });
    for (const line of describeModules(report.modules)) say(line);
    const warning = outsideWarning(report.modules);
    if (warning !== undefined) io.err(`Warning: ${warning}\n`);
    const { coverage, ...rest } = report;
    if (coverage) covered.push(coverage);
    runs.push({ label, powershell: version, ...(Object.keys(modules).length > 0 && { matrix: modules }), ok: report.errors.length === 0 && report.tests.every((t) => t.result !== "failed"), ...rest });
  }
  const write = async (name: string, text: string) => {
    const file = path.resolve(io.cwd, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  };
  if (options.junit !== undefined) await write(options.junit, toJUnit(project, runs));
  const coverage = mergeCoverage(covered);
  const total = summarize(coverage);
  if (options.coverage !== undefined) await write(options.coverage, toCobertura(project, coverage, new Date()));
  const ok = runs.every((r) => r.ok);
  if (options.json) io.out(json({ ok, project, profile, runs, ...(options.coverage !== undefined && { coverage: { ...total, files: coverage.map((f) => ({ file: f.file, ...summarize([f]), missedLines: missedLines(f) })) } }) }));
  else {
    const count = (r: TestRun, result: string) => r.tests.filter((t) => t.result === result).length;
    io.out(`\n${runs.map((r) => `${r.label}: ${count(r, "passed")} passed, ${count(r, "failed")} failed, ${count(r, "skipped")} skipped${r.errors.length > 0 ? `, ${r.errors.length} errors outside of tests` : ""}`).join("\n")}\n`);
    if (options.coverage !== undefined) io.out(`Coverage: ${total.percent} % (${total.executed} of ${total.commands} commands)\n`);
  }
  return ok ? 0 : 1;
}

async function testFiles(named: string[], folder: string): Promise<string[]> {
  const files: string[] = [];
  for (const place of named.length > 0 ? named : [folder]) {
    const kind = await fs.stat(place).catch(() => undefined);
    if (!kind) throw new WinSpaceError("TEST_RUN_FAILED", `${place} does not exist.`);
    if (kind.isFile() && !isTestFile(place)) throw new WinSpaceError("TEST_RUN_FAILED", `${place} is not a file with tests, its name must end with .Tests.ps1.`);
    files.push(...(kind.isFile() ? [place] : await findTests(place)));
  }
  if (files.length === 0) throw new WinSpaceError("TEST_RUN_FAILED", `There are no *.Tests.ps1 files in ${named.length > 0 ? named.join(", ") : folder}.`);
  return [...new Set(files)];
}

async function script(file: string): Promise<string> {
  if (!/\.ps1$/i.test(file)) throw new WinSpaceError("TOOL_NOT_AVAILABLE", `${file} is not a PowerShell script. Use "exec" for other programs.`);
  if (await fs.stat(file).then((s) => s.isFile(), () => false)) return file;
  throw new WinSpaceError("TOOL_NOT_AVAILABLE", `${file} does not exist.`);
}

function versionFor({ tools }: Config, profile: string, wanted: string | undefined): string {
  const version = wanted ?? tools.powershell.find((v) => v !== "5.1") ?? tools.powershell[0];
  if (version === undefined || !tools.powershell.includes(version)) throw notListed(version, tools.powershell, profile);
  return version;
}

/** Start of a program or of PowerShell with a text or script. */
export async function commandFor(prepared: Prepared, input: PrepareInput, request: KeptRequest): Promise<Command> {
  if (request.program) return program(prepared, request.program);
  const { script: called } = request;
  return powerShell(prepared, versionFor(prepared.config, prepared.profile, request.powershell), called ? callScript(called.file, called.args) : request.text ?? "", input);
}

async function powerShell({ space, shells, config }: Prepared, version: string, text: string, { project, scripts }: PrepareInput): Promise<Command> {
  const shell = shells.find((s) => s.version === version);
  if (!shell) throw new Error(`PowerShell ${version} is missing in the space.`);
  const request = path.join(space.paths.root, `command-${randomBytes(4).toString("hex")}.txt`);
  await fs.writeFile(request, text);
  const { module } = config.powershell;
  return { file: shell.file, args: commandArguments(space, shell, scripts, request, module === undefined ? undefined : path.join(project, module)), cwd: project };
}

async function program({ space }: Prepared, [name = "", ...args]: string[]): Promise<Command> {
  const file = await findProgram(space.env, name, space.project);
  if (file === undefined) throw new WinSpaceError("TOOL_NOT_AVAILABLE", `The program "${name}" does not exist in the space. Only tools from winspace.yaml and programs of Windows are available.`);
  // Windows starts these only through cmd, which reads arguments by its own rules
  if (/\.(cmd|bat)$/i.test(file)) throw new WinSpaceError("TOOL_NOT_AVAILABLE", `${file} is a batch file. Start it with: winspace exec -- cmd /d /c ${name}`);
  return { file, args, cwd: space.project };
}

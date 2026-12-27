import * as fs from "node:fs/promises";
import * as path from "node:path";
import { PESTER_EXAMPLE } from "./config.ts";
import type { CoveredFile } from "./coverage.ts";
import { WinSpaceError } from "./errors.ts";
import { classifyModules, type LoadedModule, type RawModule } from "./loadedModules.ts";
import { testArguments } from "./powershell.ts";
import { prepareSpace, readConfig, type PrepareInput } from "./prepare.ts";
import { run } from "./processes.ts";
import { profileFile } from "./profiles.ts";
import { findCode } from "./testFiles.ts";

export interface TestResult {
  file: string;
  /** Counts from 1. */
  line: number;
  name: string;
  result: "passed" | "failed" | "skipped";
  milliseconds: number;
  message?: string;
  /** Line of the file where the test failed, for example in the middle of a longer test. */
  failedAt?: number;
}

export interface TestReport {
  tests: TestResult[];
  /** Problems outside of single tests, for example a syntax error or a failed AfterAll. */
  errors: { file: string; message: string }[];
}

export interface TestRunReport extends TestReport {
  /** Everything that was loaded at some time, also if a test has removed it again. */
  modules: LoadedModule[];
  /** Only if asked for: which commands of the module were executed. */
  coverage?: CoveredFile[];
}

export interface TestRunInput extends Omit<PrepareInput, "test"> {
  /** Combination of the test matrix, see combinationsOf. Without a matrix the version of PowerShell. */
  version: string;
  files: string[];
  /** Also counts which commands of the module are executed. Takes longer. */
  coverage?: boolean;
}

export interface TestRunControl {
  signal: AbortSignal;
  onOutput: (text: string) => void;
  onStep: (step: string) => void;
}

/** Runs test files with one combination of versions in a space of their own, which is deleted afterwards. */
export async function runPester(input: TestRunInput, { signal, onOutput, onStep }: TestRunControl): Promise<TestRunReport> {
  const { project, profile, scripts, log, version, files, coverage = false } = input;
  const { powershell } = await readConfig(project, profile);
  const listed = powershell.dependencies.some((d) => d.name.toLowerCase() === "pester");
  if (!listed) throw new WinSpaceError("MODULE_NOT_LISTED", `Tests need Pester. Add it to ${profileFile(profile)} under "powershell.dependencies", for example Pester: "${PESTER_EXAMPLE}".`);
  if (coverage && powershell.module === undefined) throw new WinSpaceError("CONFIG_INVALID", `Coverage needs the module of the project. Name it in ${profileFile(profile)} under "powershell.module".`);
  const { space, shells: [shell] } = await prepareSpace({ ...input, test: version }, { signal, onStep });
  try {
    if (!shell) throw new Error(`PowerShell ${version} is missing in the space.`);
    onStep("Running tests");
    const [request, result] = [path.join(space.paths.temp, "winspace-request.json"), path.join(space.paths.root, "result.json")];
    await fs.writeFile(request, JSON.stringify({ files, result, ...(coverage && powershell.module !== undefined && { code: await findCode(copyOf(space.paths.modules, powershell.module)) }) }));
    const { code } = await run(space, { file: shell.file, args: testArguments(space, shell, scripts, request), cwd: project }, { signal, onOutput });
    const text = await fs.readFile(result, "utf8").catch(() => undefined);
    if (text === undefined) throw new WinSpaceError("TEST_RUN_FAILED", `PowerShell ${version} ended without a result (exit code ${code}). A test may have called "exit". The output shows more.`);
    const { modules: raw, coverage: covered, ...report } = parseReport(text);
    const modules = await classifyModules(raw, space);
    return { ...(powershell.module === undefined ? report : pointToProject(report, space.paths.modules, path.resolve(project, powershell.module))), modules, ...(coverage && powershell.module !== undefined && { coverage: originals(covered, copyOf(space.paths.modules, powershell.module), path.dirname(path.resolve(project, powershell.module))) }) };
  } finally {
    if (!(await space.dispose())) log("The test space is still in use and will be deleted later");
  }
}

const copyOf = (modules: string, module: string) => path.join(modules, path.basename(module).replace(/\.ps[dm]1$/i, ""));

/** The commands of the copy belong to the files of the project. */
const originals = (files: CoveredFile[], copy: string, original: string): CoveredFile[] => files.map((f) => ({ ...f, file: path.join(original, path.relative(copy, f.file)) }));

/** Messages name the copy of the module, which is gone by then. The user knows the original. */
function pointToProject(report: TestReport, modules: string, module: string): TestReport {
  const copy = copyOf(modules, module) + path.sep;
  const original = path.dirname(module) + path.sep;
  const fix = (text: string) => text.replaceAll(copy, original);
  return {
    tests: report.tests.map((t) => (t.message === undefined ? t : { ...t, message: fix(t.message) })),
    errors: report.errors.map((e) => ({ ...e, message: fix(e.message) })),
  };
}

interface RawReport {
  error: string | null;
  tests: { file: string; line: number; name: string; result: string; duration: number; message: string; errorLine: number }[];
  errors: { file: string; message: string }[];
  modules?: RawModule[];
  coverage?: { file: string; line: number; column: number; endLine: number; endColumn: number; hits: number }[] | null;
}

export function parseReport(text: string): TestReport & { modules: RawModule[]; coverage: CoveredFile[] } {
  const raw = JSON.parse(text.replace(/^\uFEFF/, "")) as RawReport;
  if (raw.error) throw new WinSpaceError("TEST_RUN_FAILED", raw.error);
  const covered = new Map<string, CoveredFile>();
  for (const { file, ...command } of raw.coverage ?? []) {
    const entry = covered.get(file) ?? { file, commands: [] };
    entry.commands.push(command);
    covered.set(file, entry);
  }
  return {
    tests: raw.tests.map((t) => ({
      file: t.file,
      line: t.line,
      name: t.name,
      // Pester also knows Inconclusive
      result: t.result === "Passed" ? "passed" : t.result === "Failed" ? "failed" : "skipped",
      milliseconds: t.duration,
      ...(t.message && { message: t.message }),
      ...(t.errorLine > 0 && { failedAt: t.errorLine }),
    })),
    errors: raw.errors,
    modules: raw.modules ?? [],
    coverage: [...covered.values()],
  };
}

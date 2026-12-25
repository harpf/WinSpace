import * as fs from "node:fs/promises";
import * as path from "node:path";
import { WinSpaceError } from "./errors.ts";
import { testArguments } from "./powershell.ts";
import { prepareSpace, readConfig, type PrepareInput } from "./prepare.ts";
import { run } from "./processes.ts";
import { profileFile } from "./profiles.ts";

export interface TestResult {
  file: string;
  /** Counts from 1. Pester 4 does not report it. */
  line?: number;
  name: string;
  result: "passed" | "failed" | "skipped";
  milliseconds: number;
  message?: string;
  /** Where the test failed, for example in the middle of a longer test. */
  failedAt?: { file: string; line: number };
}

export interface TestReport {
  tests: TestResult[];
  /** Problems outside of single tests, for example a syntax error or a failed AfterAll. */
  errors: { file: string; message: string }[];
}

export interface TestRunInput extends Omit<PrepareInput, "test"> {
  version: string;
  files: string[];
}

export interface TestRunControl {
  signal: AbortSignal;
  onOutput: (text: string) => void;
  onStep: (step: string) => void;
}

/** Runs test files with one version of PowerShell in a space of their own, which is deleted afterwards. */
export async function runPester(input: TestRunInput, { signal, onOutput, onStep }: TestRunControl): Promise<TestReport> {
  const { project, profile, scripts, log, version, files } = input;
  const { powershell } = await readConfig(project, profile);
  const listed = powershell.dependencies.some((d) => d.name.toLowerCase() === "pester");
  if (!listed) throw new WinSpaceError("MODULE_NOT_LISTED", `Tests need Pester. Add it to ${profileFile(profile)} under "powershell.dependencies", for example Pester: "5.7.1".`);
  const { space, shells: [shell] } = await prepareSpace({ ...input, test: version }, { signal, onStep });
  try {
    if (!shell) throw new Error(`PowerShell ${version} is missing in the space.`);
    onStep("Running tests");
    const [request, result] = [path.join(space.paths.temp, "winspace-request.json"), path.join(space.paths.root, "result.json")];
    await fs.writeFile(request, JSON.stringify({ files, result }));
    const { code } = await run(space, { file: shell.file, args: testArguments(space, shell, scripts, request), cwd: project }, { signal, onOutput });
    const text = await fs.readFile(result, "utf8").catch(() => undefined);
    if (text === undefined) throw new WinSpaceError("TEST_RUN_FAILED", `PowerShell ${version} ended without a result (exit code ${code}). A test may have called "exit". The output shows more.`);
    const report = parseReport(text);
    return powershell.module === undefined ? report : pointToProject(report, space.paths.modules, path.resolve(project, powershell.module));
  } finally {
    if (!(await space.dispose())) log("The test space is still in use and will be deleted later");
  }
}

/** Messages name the copy of the module, which is gone by then. The user knows the original. */
function pointToProject(report: TestReport, modules: string, module: string): TestReport {
  const copy = path.join(modules, path.basename(module).replace(/\.ps[dm]1$/i, "")) + path.sep;
  const original = path.dirname(module) + path.sep;
  const fix = (text: string) => text.replaceAll(copy, original);
  return {
    tests: report.tests.map((t) => ({ ...t, ...(t.message !== undefined && { message: fix(t.message) }), ...(t.failedAt && { failedAt: { ...t.failedAt, file: fix(t.failedAt.file) } }) })),
    errors: report.errors.map((e) => ({ ...e, message: fix(e.message) })),
  };
}

interface RawReport {
  error: string | null;
  tests: { file: string; line: number; name: string; result: string; duration: number; message: string; errorFile: string; errorLine: number }[];
  errors: { file: string; message: string }[];
}

export function parseReport(text: string): TestReport {
  const raw = JSON.parse(text.replace(/^\uFEFF/, "")) as RawReport;
  if (raw.error) throw new WinSpaceError("TEST_RUN_FAILED", raw.error);
  return {
    tests: raw.tests.map((t) => ({
      file: t.file,
      ...(t.line > 0 && { line: t.line }),
      name: t.name,
      // Pester also knows Pending, Inconclusive and NotRun
      result: t.result === "Passed" ? "passed" : t.result === "Failed" ? "failed" : "skipped",
      milliseconds: t.duration,
      ...(t.message && { message: t.message }),
      ...(t.errorLine > 0 && t.errorFile && { failedAt: { file: t.errorFile, line: t.errorLine } }),
    })),
    errors: raw.errors,
  };
}

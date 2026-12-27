import * as path from "node:path";
import type { TestReport } from "./pester.ts";

export interface VersionReport extends TestReport {
  /** Version of PowerShell. */
  powershell: string;
}

/** Results in the format of JUnit, which most CI servers can show. One suite for each version and file. */
export function toJUnit(project: string, reports: VersionReport[]): string {
  const suites: string[] = [];
  let [all, bad] = [0, 0];
  for (const { powershell, tests, errors } of reports) {
    const files = new Map<string, string[]>();
    const counts = new Map<string, { failed: number; errors: number; skipped: number; ms: number }>();
    const add = (file: string, xml: string, change: Partial<{ failed: number; errors: number; skipped: number; ms: number }>) => {
      files.set(file, [...(files.get(file) ?? []), xml]);
      const c = counts.get(file) ?? { failed: 0, errors: 0, skipped: 0, ms: 0 };
      counts.set(file, { failed: c.failed + (change.failed ?? 0), errors: c.errors + (change.errors ?? 0), skipped: c.skipped + (change.skipped ?? 0), ms: c.ms + (change.ms ?? 0) });
    };
    const name = (file: string) => path.relative(project, file).replaceAll("\\", "/");
    for (const t of tests) {
      const head = `    <testcase classname="${escape(`${name(t.file)} (PowerShell ${powershell})`)}" name="${escape(t.name)}" time="${seconds(t.milliseconds)}"`;
      const message = t.message ?? "";
      const body = t.result === "passed" ? "/>" : t.result === "skipped" ? "><skipped/></testcase>" : `><failure message="${escape(message.split("\n")[0] ?? "")}">${escape(message)}</failure></testcase>`;
      add(t.file, head + body, { ms: t.milliseconds, failed: Number(t.result === "failed"), skipped: Number(t.result === "skipped") });
    }
    for (const e of errors) {
      add(e.file, `    <testcase classname="${escape(`${name(e.file)} (PowerShell ${powershell})`)}" name="(outside of tests)" time="0"><error message="${escape(e.message.split("\n")[0] ?? "")}">${escape(e.message)}</error></testcase>`, { errors: 1 });
    }
    for (const [file, cases] of files) {
      const c = counts.get(file) ?? { failed: 0, errors: 0, skipped: 0, ms: 0 };
      all += cases.length;
      bad += c.failed + c.errors;
      suites.push(`  <testsuite name="${escape(`PowerShell ${powershell}: ${name(file)}`)}" tests="${cases.length}" failures="${c.failed}" errors="${c.errors}" skipped="${c.skipped}" time="${seconds(c.ms)}">\n${cases.join("\n")}\n  </testsuite>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites tests="${all}" failures="${bad}">\n${suites.join("\n")}\n</testsuites>\n`;
}

const seconds = (ms: number) => (ms / 1000).toFixed(3);

/** XML 1.0 has no way at all to write most control characters, for example those of colors. */
function escape(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*m/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "\ufffd")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;").replaceAll("\r", "&#13;");
}

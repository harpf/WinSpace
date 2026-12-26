import * as fs from "node:fs/promises";
import { release } from "node:os";
import * as path from "node:path";
import { KNOWN_VERSIONS } from "./generator.ts";
import { moduleVersions } from "./gallery.ts";
import type { HttpClient } from "./http.ts";
import type { CompanyTemplateList } from "./companyTemplates.ts";
import { formatSize } from "./inventory.ts";
import { resolvePowerShell, shellsOf } from "./powershell.ts";
import { run } from "./processes.ts";
import { describeRules, type Rules } from "./rules.ts";
import { createSpace } from "./space.ts";

export interface CheckResult {
  name: string;
  /** "error": spaces will not work. "warning": something may not work or be slow. */
  status: "ok" | "warning" | "error";
  text: string;
  solution?: string;
}

/** First builds of Windows Server 2022, Windows 11 and Windows Server 2025. */
const [SERVER_2022, WINDOWS_11] = [20348, 22000];
const [LITTLE_SPACE, TOO_LITTLE_SPACE] = [3 * 1024 ** 3, 700 * 1024 ** 2];
/** Files of a space add up to about 170 characters; without a setting, Windows allows 260. */
const LONG_ROOT = 80;

export function checkWindows(platform: string, arch: string, version: string): CheckResult {
  const name = "Windows";
  if (platform !== "win32") return { name, status: "error", text: `${platform} is not Windows.`, solution: "Open the project on Windows. A remote connection to a Windows computer works too." };
  const build = Number(version.split(".")[2]);
  const text = `Version ${version}, ${arch}`;
  if (arch !== "x64") return { name, status: "error", text, solution: "WinSpace supports only x64." };
  if (build !== SERVER_2022 && !(build >= WINDOWS_11)) return { name, status: "warning", text, solution: "This version is not supported. WinSpace is made for Windows 11, Windows Server 2022 and 2025." };
  return { name, status: "ok", text };
}

export function checkFolder(root: string): CheckResult {
  const name = "Folder for spaces";
  if (/^[\\/]{2}/.test(root)) return { name, status: "warning", text: root, solution: "A network folder is slow and can block files. Choose a local folder with the setting winspace.root." };
  if (/[\\/]OneDrive/i.test(root)) return { name, status: "warning", text: root, solution: "OneDrive would upload every space. Choose another folder with the setting winspace.root." };
  if (root.length > LONG_ROOT) return { name, status: "warning", text: `${root} (${root.length} characters)`, solution: "Windows PowerShell 5.1 can fail with long paths. Choose a short folder with the setting winspace.root." };
  return { name, status: "ok", text: root };
}

export function checkDisk(free: number): CheckResult {
  const [name, text] = ["Free disk space", formatSize(free)];
  const solution = "A space with PowerShell 7 needs about 300 MB, parallel profiles and test runs need their own. Free some space or choose another drive with winspace.root.";
  if (free < TOO_LITTLE_SPACE) return { name, status: "error", text, solution };
  return free < LITTLE_SPACE ? { name, status: "warning", text, solution } : { name, status: "ok", text };
}

/** Reads the answer of Windows PowerShell: version, language mode and the policies set by administrators. */
export function checkPowerShell(output: string): CheckResult[] {
  const [version, mode, machine, user] = output.trim().split("|");
  if (!version?.startsWith("5.1") || mode === undefined || machine === undefined || user === undefined) {
    return [{ name: "Windows PowerShell 5.1", status: "error", text: `Unexpected answer: ${output.trim().slice(0, 300) || "none"}`, solution: "Start powershell.exe by hand and see whether it reports an error." }];
  }
  const policy = [machine, user].find((p) => p !== "Undefined");
  const blocked = policy === "Restricted" || policy === "AllSigned";
  return [
    { name: "Windows PowerShell 5.1", status: "ok", text: `Version ${version}` },
    mode === "FullLanguage" ? { name: "Language mode", status: "ok", text: mode }
      : { name: "Language mode", status: "error", text: mode, solution: "An administrator restricts PowerShell, for example with AppLocker or App Control. Ask for an exception; WinSpace does not work around it." },
    blocked ? { name: "Execution policy", status: "error", text: `Group policy: ${policy}`, solution: "The group policy blocks the scripts of WinSpace. Ask an administrator for RemoteSigned; WinSpace does not work around it." }
      : { name: "Execution policy", status: "ok", text: policy === undefined ? "Not set by a group policy" : `Group policy: ${policy}` },
  ];
}

/** Undefined if the company offers no templates. Spaces also work without them. */
export function checkTemplates({ folder, names, problem }: CompanyTemplateList): CheckResult | undefined {
  const name = "Templates of the company";
  if (folder === undefined) return undefined;
  if (problem !== undefined) return { name, status: "warning", text: problem, solution: "Open the folder in the Explorer of this computer. If that fails too, ask the administrator who sets the group policies of WinSpace." };
  return { name, status: "ok", text: `${names.length} in ${folder}` };
}

/** Looks for reasons why spaces may not work here. Its only traces are the folder of WinSpace and a space that is deleted again. */
export async function checkSystem({ root, http, readRules, readTemplates, signal }: { root: string; http: HttpClient; readRules: () => Promise<Rules>; readTemplates: () => Promise<CompanyTemplateList>; signal?: AbortSignal }): Promise<CheckResult[]> {
  const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const reach = async (name: string, ask: () => Promise<unknown>, solution: string): Promise<CheckResult> => {
    const start = performance.now();
    try {
      await ask();
      return { name, status: "ok", text: `Answers in ${((performance.now() - start) / 1000).toFixed(1)} s` };
    } catch (e) {
      signal?.throwIfAborted();
      return { name, status: "error", text: reason(e), solution };
    }
  };
  const local = async (): Promise<CheckResult[]> => {
    const results: CheckResult[] = [];
    const start = performance.now();
    try {
      const space = await createSpace(root, { kind: "test", project: "", tools: [], env: {}, ...(signal && { signal }) });
      try {
        results.push({ name: "Creating a space", status: "ok", text: `${Math.round(performance.now() - start)} ms` });
        results.push(checkDisk(await fs.statfs(root).then((s) => s.bavail * s.bsize)));
        const [shell] = await shellsOf(space, ["5.1"]);
        let output = "";
        // No file: that also works if the execution policy blocks scripts
        const script = "\"$($PSVersionTable.PSVersion)|$($ExecutionContext.SessionState.LanguageMode)|$(Get-ExecutionPolicy -Scope MachinePolicy)|$(Get-ExecutionPolicy -Scope UserPolicy)\"";
        if (shell) await run(space, { file: shell.file, args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], cwd: space.paths.temp }, { onOutput: (t) => (output += t), ...(signal && { signal }) });
        results.push(...checkPowerShell(output));
      } finally {
        await space.dispose();
      }
    } catch (e) {
      signal?.throwIfAborted();
      results.push({ name: results.length === 0 ? "Creating a space" : "Windows PowerShell 5.1", status: "error", text: reason(e), solution: results.length === 0 ? `Check whether you may write to ${path.dirname(root)}, or choose another folder with winspace.root.` : "Check whether powershell.exe starts on this computer. An administrator may have blocked it." });
    }
    return results;
  };
  const proxy = "Check the network and the proxy of VS Code (setting http.proxy). Without this address, no new space can be filled.";
  // First, because mirrors change where the network is checked
  const rules = await readRules().then(
    (r): CheckResult => ({ name: "Rules of the company", status: "ok", text: describeRules(r) }),
    (e: unknown): CheckResult => ({ name: "Rules of the company", status: "error", text: reason(e), solution: "Ask the administrator who sets the group policies of WinSpace. Until then, no space can start." }),
  );
  const [inside, templates, ...network] = await Promise.all([
    local(),
    readTemplates().then(checkTemplates),
    reach("PowerShell Gallery", () => moduleVersions(http, "Pester", signal), proxy),
    reach("GitHub", () => resolvePowerShell(KNOWN_VERSIONS.powershell, http, signal), "Check the network and the proxy of VS Code (setting http.proxy). PowerShell 7 comes from GitHub; versions that are already downloaded work without it."),
  ]);
  return [checkWindows(process.platform, process.arch, release()), checkFolder(root), rules, ...(templates ? [templates] : []), ...inside, ...network];
}

export function describeChecks(results: CheckResult[], version: string): string {
  const icons = { ok: "✅", warning: "⚠️", error: "❌" };
  const cell = (text: string) => text.replace(/\s+/g, " ").replaceAll("|", "\\|");
  const count = (status: CheckResult["status"]) => results.filter((r) => r.status === status).length;
  const [errors, warnings] = [count("error"), count("warning")];
  return [
    "# WinSpace system check",
    "",
    errors + warnings === 0 ? "Everything is fine." : `${errors} problems, ${warnings} warnings.`,
    "",
    "| | Check | Result |",
    "| --- | --- | --- |",
    ...results.map((r) => `| ${icons[r.status]} | ${r.name} | ${cell(r.text)} |`),
    ...results.filter((r) => r.solution !== undefined).flatMap((r) => ["", `**${r.name}:** ${r.solution}`]),
    "",
    `WinSpace ${version}. The result can contain your user name in paths; look at it before you share it.`,
    "",
  ].join("\n");
}

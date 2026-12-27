import * as fs from "node:fs/promises";
import * as path from "node:path";
import { WinSpaceError } from "./errors.ts";
import { NotFoundError, type HttpClient } from "./http.ts";
import { run, type ProcessIO } from "./processes.ts";
import { POWERSHELL_ADDRESS } from "./sources.ts";
import { isSha256, type Artifact } from "./store.ts";
import type { Space, ToolSetup } from "./space.ts";
import type { VersionRange } from "./versions.ts";

const windows = process.platform === "win32";
const TOOL_ID = "powershell";

/** One PowerShell of a space. */
export interface Shell {
  edition: "5.1" | "7";
  /** As in winspace.yaml. */
  version: string;
  file: string;
  /** Folders with the modules that belong to it. */
  systemModules: string[];
  /** Only with a list of system modules in 5.1, which cannot load them when needed: loaded at the start. */
  load?: string[];
}

/** Finds PowerShell 7 and its published checksum on GitHub. */
export async function resolvePowerShell(version: string, http: HttpClient, signal?: AbortSignal): Promise<Artifact> {
  const base = `${POWERSHELL_ADDRESS}/v${version}`;
  const name = `PowerShell-${version}-win-x64.zip`;
  let sums: string;
  try {
    sums = await http.getText(`${base}/hashes.sha256`, signal);
  } catch (e) {
    if (e instanceof NotFoundError) throw new WinSpaceError("VERSION_NOT_FOUND", `PowerShell ${version} does not exist on GitHub.`, { cause: e });
    throw e;
  }
  const line = sums.split(/\r?\n/).map((l) => l.trim().split(/\s+\*?/)).find(([, file]) => file === name);
  const sha256 = line?.[0]?.toLowerCase();
  if (sha256 === undefined || !isSha256(sha256)) throw new WinSpaceError("CHECKSUM_MISMATCH", `The release of PowerShell ${version} contains no checksum for ${name}.`);
  return { url: `${base}/${name}`, sha256 };
}

/** Puts PowerShell 7 into a space. 5.1 needs nothing, it is part of Windows. */
export function powerShellSetup(archive: string, skip?: (name: string) => boolean): ToolSetup {
  return {
    id: TOOL_ID,
    archive: { file: archive, ...(skip && { options: { skip } }) },
    environment: (folder = "") => ({
      path: [folder],
      variables: { POWERSHELL_TELEMETRY_OPTOUT: "1", POWERSHELL_UPDATECHECK: "Off" },
    }),
  };
}

export async function shellsOf(space: Space, versions: string[]): Promise<Shell[]> {
  const system = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0");
  const shells = versions.map((version): Shell => {
    if (version === "5.1") return { edition: "5.1", version, file: path.join(system, "powershell.exe"), systemModules: [space.systemModules] };
    const folder = path.join(space.paths.tools, TOOL_ID);
    return { edition: "7", version, file: path.join(folder, "pwsh.exe"), systemModules: [path.join(folder, "Modules"), space.systemModules] };
  });
  for (const shell of shells) {
    if (await fs.stat(shell.file).then((s) => s.isFile(), () => false)) continue;
    throw new WinSpaceError("TOOL_NOT_AVAILABLE", shell.edition === "5.1" ? "Windows PowerShell 5.1 does not exist on this computer. Remove \"5.1\" from winspace.yaml or use a Windows version that contains it." : `${shell.file} is missing.`);
  }
  return shells;
}

/** Folder with the PowerShell scripts, next to the bundled extension. */
export type ScriptFolder = string;

function scriptArguments(scripts: ScriptFolder, script: string, args: Record<string, string | undefined>): string[] {
  return [
    ...(windows ? ["-ExecutionPolicy", "RemoteSigned"] : []),
    "-File", path.join(scripts, script),
    ...Object.entries(args).flatMap(([name, value]) => (value === undefined ? [] : [`-${name}`, value])),
  ];
}

/** Arguments for a PowerShell that works in the space. "module" is loaded at the start. */
export function enterSpaceArguments(space: Space, shell: Shell, scripts: ScriptFolder, options: { module?: string; interactive: boolean; label?: string }): string[] {
  return [
    "-NoLogo", "-NoProfile", options.interactive ? "-NoExit" : "-NonInteractive",
    ...scriptArguments(scripts, "Enter-Space.ps1", {
      Modules: space.paths.modules,
      SystemModules: shell.systemModules.join(path.delimiter),
      Load: shell.load?.join("|"),
      Module: options.module,
      Label: options.interactive ? `${options.label ? `${options.label} ` : ""}PS ${shell.version}` : undefined,
    }),
  ];
}

/** Arguments for a test run. "request" is the file with the list of tests. */
export function testArguments(space: Space, shell: Shell, scripts: ScriptFolder, request: string): string[] {
  return [
    "-NoLogo", "-NoProfile", "-NonInteractive",
    ...scriptArguments(scripts, "Invoke-Tests.ps1", { WinSpaceRequest: request, Modules: space.paths.modules, SystemModules: shell.systemModules.join(path.delimiter), Load: shell.load?.join("|") }),
  ];
}

/** Arguments to run a text without a terminal. "request" is the file with the text. */
export function commandArguments(space: Space, shell: Shell, scripts: ScriptFolder, request: string, module?: string): string[] {
  return [
    "-NoLogo", "-NoProfile", "-NonInteractive",
    ...scriptArguments(scripts, "Invoke-InSpace.ps1", { WinSpaceRequest: request, Modules: space.paths.modules, SystemModules: shell.systemModules.join(path.delimiter), Load: shell.load?.join("|"), Module: module }),
  ];
}

/** Text that calls a script. Like "-File", it takes "-Name" for parameters and everything else as plain text. */
export function callScript(file: string, args: string[]): string {
  // PowerShell also accepts typographic quotes as the end of a text
  const quote = (text: string) => `'${text.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
  return ["&", quote(file), ...args.map((a) => (/^-[a-z_]\w*:?$/i.test(a) ? a : quote(a)))].join(" ");
}

export interface Manifest {
  version: string;
  required: { name: string; range: VersionRange }[];
}

/** Reads a manifest with PowerShell itself, because it can contain expressions. */
export async function readManifest(space: Space, shell: Shell, scripts: ScriptFolder, file: string, io: ProcessIO = {}): Promise<Manifest> {
  const result = path.join(space.paths.temp, "manifest.json");
  let output = "";
  const { code } = await run(space, {
    file: shell.file,
    args: ["-NoLogo", "-NoProfile", "-NonInteractive", ...scriptArguments(scripts, "Read-Manifest.ps1", { Manifest: file, Result: result })],
    cwd: space.paths.temp,
  }, { ...io, onOutput: (text) => (output += text) });
  if (code !== 0) throw new WinSpaceError("MODULE_INVALID", `${file} cannot be read: ${output.trim()}`);
  const raw = JSON.parse(await fs.readFile(result, "utf8")) as { version: string; required: { name: string; min: string | null; max: string | null; exact: string | null }[] };
  return {
    version: raw.version,
    required: raw.required.map(({ name, min, max, exact }) => ({
      name,
      range: exact ? { min: exact, max: exact } : { ...(min && { min }), ...(max && { max }) },
    })),
  };
}

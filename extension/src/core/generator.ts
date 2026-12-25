import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { stringify } from "yaml";
import { CONFIG_FILE, parseConfig, PESTER_EXAMPLE, PESTER_MAJOR } from "./config.ts";
import { WinSpaceError } from "./errors.ts";
import type { HttpClient } from "./http.ts";
import { GALLERY_ADDRESS } from "./modules.ts";
import { createFile, projectName } from "./profiles.ts";
import { kindOf } from "./removeTree.ts";
import { compareVersions } from "./versions.ts";

export interface Versions {
  powershell: string;
  pester: string;
}

/** Used without a network, and as the lowest result. To be raised with releases of WinSpace. */
export const KNOWN_VERSIONS: Versions = { powershell: "7.6.11", pester: PESTER_EXAMPLE };
/** The address that PowerShell itself asks for update notifications. */
const POWERSHELL_LTS = "https://aka.ms/pwsh-buildinfo-lts";

/** Asks for the newest LTS version of PowerShell 7 and the newest supported Pester. */
export async function newestVersions(http: HttpClient, log: (text: string) => void, signal?: AbortSignal): Promise<Versions> {
  const ask = async (name: string, known: string, address: string, read: (text: string) => string | undefined): Promise<string> => {
    try {
      const version = read(await http.getText(address, signal));
      if (version !== undefined) return compareVersions(version, known) > 0 ? version : known;
      log(`${address} names no version of ${name} that can be used. Taking ${known}.`);
    } catch (e) {
      signal?.throwIfAborted();
      log(`The newest version of ${name} is unknown, taking ${known}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return known;
  };
  const [powershell, pester] = await Promise.all([
    ask("PowerShell", KNOWN_VERSIONS.powershell, POWERSHELL_LTS, (text) => /"ReleaseTag"\s*:\s*"v(7\.\d+\.\d+)"/.exec(text)?.[1]),
    ask("Pester", KNOWN_VERSIONS.pester, `${GALLERY_ADDRESS}/FindPackagesById()?id='Pester'&$filter=IsLatestVersion`, (text) => {
      const version = /<d:Version>(\d+\.\d+\.\d+)<\/d:Version>/.exec(text)?.[1];
      return version?.split(".")[0] === PESTER_MAJOR ? version : undefined;
    }),
  ]);
  return { powershell, pester };
}

export interface FoundModule {
  /** Path of the manifest in the project, with "/". */
  manifest: string;
  /** Editions of PowerShell in which the module runs according to its manifest. */
  editions: ("5.1" | "7")[];
}

const SKIPPED = new Set(["node_modules", "tests", "test", "bin", "obj"]);
const MAX_DEPTH = 4;

/** Finds the manifests of modules. Links and folders that begin with a dot are left out. */
export async function findModules(project: string): Promise<FoundModule[]> {
  const found: FoundModule[] = [];
  const search = async (folder: string, depth: number): Promise<void> => {
    for (const entry of await fs.readdir(path.join(project, folder), { withFileTypes: true }).catch(() => [])) {
      const name = folder === "" ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH && !entry.name.startsWith(".") && !SKIPPED.has(entry.name.toLowerCase())) await search(name, depth + 1);
      } else if (entry.isFile() && /\.psd1$/i.test(entry.name)) {
        const text = decodeManifest(await fs.readFile(path.join(project, name)));
        // Other .psd1 files hold only data, for example translations
        if (/^\s*['"]?ModuleVersion['"]?\s*=/im.test(text)) found.push({ manifest: name, editions: editionsOf(text) });
      }
    }
  };
  await search("", 0);
  return found.sort((a, b) => a.manifest.split("/").length - b.manifest.split("/").length || a.manifest.localeCompare(b.manifest));
}

/** New-ModuleManifest of 5.1 writes UTF-16. */
function decodeManifest(data: Buffer): string {
  return data[0] === 0xff && data[1] === 0xfe ? data.toString("utf16le") : data.toString("utf8");
}

function editionsOf(text: string): FoundModule["editions"] {
  const value = (name: string) => new RegExp(`^\\s*['"]?${name}['"]?\\s*=\\s*(@\\([^)]*\\)|[^\\r\\n#]*)`, "im").exec(text)?.[1] ?? "";
  const editions = value("CompatiblePSEditions");
  const [desktop, core] = [/desktop/i.test(editions), /core/i.test(editions)];
  if ((core && !desktop) || /['"]?[67]\b/.test(value("PowerShellVersion"))) return ["7"];
  return desktop && !core ? ["5.1"] : ["5.1", "7"];
}

/** Text of a new winspace.yaml. Without a module, it is for a project that only has scripts. */
export async function proposeConfig(project: string, versions: Versions, module?: FoundModule): Promise<string> {
  const powershell = (module?.editions ?? ["5.1", "7"]).map((e) => (e === "7" ? versions.powershell : e));
  const tests = (await fs.readdir(project, { withFileTypes: true })).find((e) => e.isDirectory() && /^tests?$/i.test(e.name))?.name;
  const scalar = (value: string) => stringify(value, { lineWidth: 0 }).trimEnd();
  const text = [
    "# Development environment of this project. WinSpace creates it anew at every start.",
    "# All entries: https://github.com/harpf/WinSpace/blob/main/docs/configuration.md",
    "version: 1",
    `name: ${scalar(projectName(project))}`,
    "",
    "tools:",
    `  powershell: [${powershell.map((v) => `"${v}"`).join(", ")}]`,
    "",
    "powershell:",
    ...(module ? [`  module: ${scalar(module.manifest)}`] : []),
    ...(tests !== undefined ? [`  tests: ${scalar(tests)}`] : []),
    "  dependencies:",
    `    Pester: "${versions.pester}"`,
    "",
  ].join("\n");
  const { problems } = parseConfig(text);
  if (problems[0]) throw new WinSpaceError("CONFIG_INVALID", `No valid ${CONFIG_FILE} can be proposed for this project: ${problems[0].message}`);
  return text;
}

export const isModuleName = (name: string) => /^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(name) && !name.endsWith(".");

/** Creates a small module with a test. Nothing is written if one of its files exists. */
export async function createModule(project: string, name: string): Promise<FoundModule> {
  if (!isModuleName(name)) throw new WinSpaceError("MODULE_INVALID", `"${name}" is not a name for a module.`);
  const files: [string, string][] = [
    [`${name}/${name}.psd1`, `@{
    RootModule           = '${name}.psm1'
    ModuleVersion        = '0.1.0'
    GUID                 = '${randomUUID()}'
    Description          = '${name}'
    PowerShellVersion    = '5.1'
    CompatiblePSEditions = @('Desktop', 'Core')
    FunctionsToExport    = @('Get-Greeting')
    CmdletsToExport      = @()
    VariablesToExport    = @()
    AliasesToExport      = @()
}
`],
    [`${name}/${name}.psm1`, `function Get-Greeting {
    [CmdletBinding()]
    param(
        [string] $Name = 'World'
    )
    "Hello $Name"
}
`],
    [`tests/${name}.Tests.ps1`, `BeforeAll {
    # Loads the copy of the module in the fresh space, not one of this computer
    Import-Module ${name} -Force
}

Describe 'Get-Greeting' {
    It 'greets the world' {
        Get-Greeting | Should -Be 'Hello World'
    }

    It 'greets <_>' -ForEach 'Ada', 'Grace' {
        Get-Greeting -Name $_ | Should -Be "Hello $_"
    }
}
`],
  ];
  for (const [file] of files) {
    if ((await kindOf(path.join(project, file))) !== "missing") throw new WinSpaceError("FILE_EXISTS", `${file} already exists. Nothing was created.`);
  }
  for (const [file, text] of files) await createFile(path.join(project, path.dirname(file)), path.basename(file), text);
  return { manifest: `${name}/${name}.psd1`, editions: ["5.1", "7"] };
}

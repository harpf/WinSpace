import { spawn } from "node:child_process";
import * as path from "node:path";
import { GALLERY, parseConfig, parseProfile, problemAt, type Config, type ConfigProblem } from "./config.ts";
import { WinSpaceError } from "./errors.ts";
import type { HttpClient, Mirror } from "./http.ts";
import { GALLERY_ADDRESS, GIT_ADDRESS, GIT_LATEST, GIT_RELEASES, kindOfRepository, NODE_ADDRESS, POWERSHELL_ADDRESS, POWERSHELL_LTS, PYTHON_ADDRESS } from "./sources.ts";
import { compareVersions } from "./versions.ts";

/** Rules that an administrator sets for a computer, see docs/company-rules.md. */
export interface Rules {
  galleryMirror?: string;
  powershellMirror?: string;
  nodeMirror?: string;
  pythonMirror?: string;
  gitMirror?: string;
  /** Patterns such as "Company.*". Undefined: all modules are allowed. */
  allowedModules?: string[];
  blockedModules?: string[];
  minimumPowerShell?: string;
  /** False: no modules with a "path". */
  allowModulesFromPath?: boolean;
  /** Addresses or patterns; "PSGallery" stands for the PowerShell Gallery. Undefined: all. */
  allowedRepositories?: string[];
  /** Folder with templates of the company. */
  templateFolder?: string;
  contactText?: string;
}

export const RULES_KEY = "SOFTWARE\\Policies\\WinSpace";
export const RULE_NAMES = ["GalleryMirror", "PowerShellMirror", "NodeMirror", "PythonMirror", "GitMirror", "AllowedModules", "BlockedModules", "MinimumPowerShell", "AllowModulesFromPath", "AllowedRepositories", "TemplateFolder", "ContactText"] as const;

export interface RegistryValue {
  name: string;
  /** For example "String", "MultiString" or "Key" for a subkey. */
  kind: string;
  data: string[];
}

/** A rule that is not understood is an error: to ignore it would allow what the company forbids. */
export function parseRules(values: RegistryValue[]): Rules {
  const rules: Rules = {};
  const wrong = (name: string, why: string) => new WinSpaceError("RULES_INVALID", `The rule "${name}" of your company cannot be used: ${why} No space can start until an administrator corrects HKEY_LOCAL_MACHINE\\${RULES_KEY}.`);
  for (const { name, kind, data } of values) {
    const rule = RULE_NAMES.find((r) => r.toLowerCase() === name.toLowerCase());
    if (name === "" && data.join("") === "") continue; // default value of the key
    if (!rule) throw wrong(name || "(default)", "this version of WinSpace does not know it.");
    if (!["String", "ExpandString", "MultiString"].includes(kind)) throw wrong(rule, `it must be a text, not ${kind}.`);
    const text = data.join("\n").trim();
    const list = data.flatMap((d) => d.split(/[;,\r\n]/)).map((d) => d.trim()).filter(Boolean);
    switch (rule) {
      case "GalleryMirror":
      case "PowerShellMirror":
      case "NodeMirror":
      case "PythonMirror":
      case "GitMirror": {
        if (!URL.canParse(text) || new URL(text).protocol !== "https:" || /[?#]/.test(text)) throw wrong(rule, `"${text}" is not an address that begins with https://.`);
        rules[({ GalleryMirror: "galleryMirror", PowerShellMirror: "powershellMirror", NodeMirror: "nodeMirror", PythonMirror: "pythonMirror", GitMirror: "gitMirror" } as const)[rule]] = text.replace(/\/+$/, "");
        break;
      }
      case "AllowedModules":
      case "BlockedModules": {
        const bad = list.find((l) => !/^[A-Za-z0-9._*-]+$/.test(l));
        if (bad !== undefined) throw wrong(rule, `"${bad}" is not the name of a module.`);
        if (list.length === 0) throw wrong(rule, "the list is empty.");
        rules[rule === "AllowedModules" ? "allowedModules" : "blockedModules"] = list;
        break;
      }
      case "MinimumPowerShell":
        if (!/^7\.\d+\.\d+$/.test(text)) throw wrong(rule, `"${text}" is not a version such as 7.6.0.`);
        rules.minimumPowerShell = text;
        break;
      case "AllowedRepositories": {
        const bad = list.find((l) => l.toLowerCase() !== GALLERY.toLowerCase() && !/^(https?:\/\/[^/*]+(\/|$)|\\\\[^\\*]+\\|[a-z]:\\)/i.test(l));
        if (bad !== undefined) throw wrong(rule, `"${bad}" is neither PSGallery nor a web address, a share or a complete path.`);
        if (list.length === 0) throw wrong(rule, "the list is empty.");
        rules.allowedRepositories = list;
        break;
      }
      case "AllowModulesFromPath":
        if (!/^(true|false)$/i.test(text)) throw wrong(rule, `"${text}" is neither true nor false.`);
        rules.allowModulesFromPath = text.toLowerCase() === "true";
        break;
      case "TemplateFolder":
        if (!/^(\\\\[^\\/?.][^\\/]*\\[^\\/]+|[a-z]:\\)/i.test(text)) throw wrong(rule, `"${text}" is neither a share such as \\\\server\\templates nor a complete path.`);
        rules.templateFolder = text;
        break;
      case "ContactText":
        if (text !== "") rules.contactText = text;
    }
  }
  return rules;
}

/** Only .NET and no commands: it starts faster, and reg.exe is often blocked and damages umlauts. */
const SCRIPT = [
  "$ErrorActionPreference='Stop'",
  "$b={param($t) [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$t))}",
  `$k=[Microsoft.Win32.RegistryKey]::OpenBaseKey('LocalMachine','Registry64').OpenSubKey('${RULES_KEY}')`,
  "if($k){foreach($n in $k.GetValueNames()){$d=foreach($v in $k.GetValue($n)){& $b $v};[Console]::Out.WriteLine('v:'+(& $b $n)+':'+$k.GetValueKind($n)+':'+($d -join ','))};foreach($n in $k.GetSubKeyNames()){[Console]::Out.WriteLine('v:'+(& $b $n)+':Key:')}}",
  "[Console]::Out.WriteLine('END')",
].join(";");

export function parseRegistryOutput(output: string): RegistryValue[] {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.at(-1) !== "END") throw new Error(output.trim().slice(0, 300) || "no answer");
  const text = (base64: string) => Buffer.from(base64, "base64").toString("utf8");
  return lines.slice(0, -1).map((line) => {
    const [, name = "", kind = "", data = ""] = line.split(":");
    return { name: text(name), kind, data: data === "" ? [] : data.split(",").map(text) };
  });
}

/** Reads the rules of this computer. Elsewhere than on Windows there are none. */
export async function readRules(): Promise<Rules> {
  if (process.platform !== "win32") return {};
  const file = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  let values: RegistryValue[];
  try {
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(file, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", SCRIPT], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
      let text = "";
      for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (t: string) => (text += t));
      child.once("error", reject);
      child.once("close", () => resolve(text));
    });
    values = parseRegistryOutput(output);
  } catch (e) {
    throw new WinSpaceError("RULES_INVALID", `WinSpace cannot find out whether your company has set rules: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  return parseRules(values);
}

const matches = (name: string, pattern: string) => new RegExp(`^${pattern.replace(/[.+\-\\/?()[\]{}^$|]/g, "\\$&").replaceAll("*", ".*")}$`, "i").test(name);

export function isModuleAllowed(name: string, { allowedModules, blockedModules = [] }: Rules): boolean {
  return !blockedModules.some((p) => matches(name, p)) && (allowedModules === undefined || allowedModules.some((p) => matches(name, p)));
}

/** Without "..", so that an address cannot leave the place that a pattern allows. */
function normalAddress(address: string): string {
  return (kindOfRepository(address) === "folder" ? path.win32.normalize(address) : new URL(address).href).replace(/[\\/]+$/, "");
}

export function isRepositoryAllowed(address: string, { allowedRepositories }: Rules): boolean {
  if (allowedRepositories === undefined) return true;
  if (address === GALLERY_ADDRESS) return allowedRepositories.some((p) => p.toLowerCase() === GALLERY.toLowerCase());
  return allowedRepositories.some((p) => matches(normalAddress(address), p.replace(/[\\/]+$/, "")));
}

const blockedRepository = (address: string, rules: Rules) => withContact(`${address === GALLERY_ADDRESS ? "The PowerShell Gallery" : address} is not among the repositories that your company allows.`, rules);

export const isPowerShellAllowed = (version: string, { minimumPowerShell }: Rules): boolean => version === "5.1" || minimumPowerShell === undefined || compareVersions(version, minimumPowerShell) >= 0;

const withContact = (text: string, { contactText }: Rules) => (contactText === undefined ? text : `${text} ${contactText}`);

/** "by" names what needs the module, if the user did not list it. */
export function blockedModule(name: string, rules: Rules, by?: string): WinSpaceError {
  return new WinSpaceError("BLOCKED_BY_COMPANY", withContact(`${name}${by === undefined ? "" : `, which ${by} needs,`} is blocked by a rule of your company.`, rules));
}

interface Violation {
  path: (string | number)[];
  message: string;
}

/** Entries of a configuration that the rules forbid. */
export function violations(config: Config, rules: Rules): Violation[] {
  return [
    ...config.tools.powershell.flatMap((v, i): Violation[] => (isPowerShellAllowed(v, rules) ? []
      : [{ path: ["tools", "powershell", i], message: withContact(`PowerShell ${v} is too old. A rule of your company requires ${rules.minimumPowerShell ?? ""} or later.`, rules) }])),
    ...(config.powershell.testMatrix.powershell ?? []).flatMap((v, i): Violation[] => (isPowerShellAllowed(v, rules) ? []
      : [{ path: ["powershell", "testMatrix", "powershell", i], message: withContact(`PowerShell ${v} is too old. A rule of your company requires ${rules.minimumPowerShell ?? ""} or later.`, rules) }])),
    ...config.powershell.dependencies.filter((d) => !isModuleAllowed(d.name, rules)).map((d): Violation => ({ path: ["powershell", "dependencies", d.name], message: blockedModule(d.name, rules).message })),
    ...Object.entries(config.powershell.repositories).filter(([, a]) => !isRepositoryAllowed(a, rules)).map(([name, a]): Violation => ({ path: ["powershell", "repositories", name], message: blockedRepository(a, rules) })),
    ...(isRepositoryAllowed(GALLERY_ADDRESS, rules) ? [] : config.powershell.dependencies.filter((d) => d.source.kind === "repository" && d.source.repository === GALLERY))
      .map((d): Violation => ({ path: ["powershell", "dependencies", d.name], message: `${d.name}: ${blockedRepository(GALLERY_ADDRESS, rules)}` })),
    ...(rules.allowModulesFromPath === false ? config.powershell.dependencies.filter((d) => d.source.kind === "path") : [])
      .map((d): Violation => ({ path: ["powershell", "dependencies", d.name], message: withContact(`${d.name} comes from a folder. A rule of your company does not allow that.`, rules) })),
  ];
}

export function checkRules(config: Config, rules: Rules): void {
  const [first] = violations(config, rules);
  if (first) throw new WinSpaceError("BLOCKED_BY_COMPANY", first.message);
}

/** All problems of a file: its own mistakes, or what the rules forbid. "base" is the text of winspace.yaml for a profile. */
export function problemsOf(text: string, base: string | undefined, rules: Rules): ConfigProblem[] {
  const { config, problems } = base === undefined ? parseConfig(text) : parseProfile(text, base);
  return config ? violations(config, rules).map((v) => problemAt(text, v.path, v.message)) : problems;
}

/** Lines for the system check. */
export function describeRules(rules: Rules): string {
  const parts = [
    rules.galleryMirror && `modules from ${rules.galleryMirror}`,
    rules.powershellMirror && `PowerShell 7 from ${rules.powershellMirror}`,
    rules.nodeMirror && `Node from ${rules.nodeMirror}`,
    rules.pythonMirror && `Python from ${rules.pythonMirror}`,
    rules.gitMirror && `Git from ${rules.gitMirror}`,
    rules.allowedModules && `allowed modules: ${rules.allowedModules.join(", ")}`,
    rules.blockedModules && `blocked modules: ${rules.blockedModules.join(", ")}`,
    rules.minimumPowerShell && `PowerShell 7 from version ${rules.minimumPowerShell}`,
    rules.allowedRepositories && `allowed repositories: ${rules.allowedRepositories.join(", ")}`,
    rules.allowModulesFromPath === false && "no modules from folders",
    rules.templateFolder && `templates from ${rules.templateFolder}`,
    rules.contactText,
  ].filter(Boolean);
  return parts.length === 0 ? "None" : parts.join("; ");
}

export function mirrorsOf({ galleryMirror, powershellMirror, nodeMirror, pythonMirror, gitMirror }: Rules): Mirror[] {
  return [
    ...(galleryMirror === undefined ? [] : [{ from: GALLERY_ADDRESS, to: galleryMirror }]),
    ...(powershellMirror === undefined ? [] : [{ from: POWERSHELL_ADDRESS, to: powershellMirror }, { from: POWERSHELL_LTS, to: `${powershellMirror}/lts.json` }]),
    ...(nodeMirror === undefined ? [] : [{ from: NODE_ADDRESS, to: nodeMirror }]),
    ...(pythonMirror === undefined ? [] : [{ from: PYTHON_ADDRESS, to: pythonMirror }]),
    // A web server for files offers answers of an interface only under names with an ending
    ...(gitMirror === undefined ? [] : [{ from: GIT_ADDRESS, to: gitMirror }, { from: GIT_RELEASES, to: gitMirror, ending: "/release.json" }, { from: GIT_LATEST, to: `${gitMirror}/latest.json` }]),
  ];
}

/** The rules of this computer for all parts of the extension. */
export class CompanyRules {
  readonly #http: HttpClient;
  readonly #read: () => Promise<Rules>;
  readonly #listeners = new Set<() => void>();
  /** As they were last read, for the editor. A start always reads them again. */
  current: Rules = {};

  constructor(http: HttpClient, read: () => Promise<Rules> = readRules) {
    this.#http = http;
    this.#read = read;
  }

  /** Rejects if the rules cannot be read or understood. */
  async read(): Promise<Rules> {
    const rules = await this.#read();
    this.#http.mirrors = mirrorsOf(rules);
    // Also for suggestions and modules that others need
    this.#http.forbidden = isRepositoryAllowed(GALLERY_ADDRESS, rules) ? [] : [{ address: GALLERY_ADDRESS, message: blockedRepository(GALLERY_ADDRESS, rules) }];
    if (JSON.stringify(rules) !== JSON.stringify(this.current)) {
      this.current = rules;
      for (const listener of this.#listeners) listener();
    }
    return rules;
  }

  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }
}

import * as path from "node:path";

export interface SpacePaths {
  root: string;
  tools: string;
  modules: string;
  home: string;
  temp: string;
  cache: string;
  /** Copy of the project, only in isolated test spaces. */
  project: string;
}

export interface ToolEnvironment {
  /** Folders for PATH. */
  path: string[];
  variables: Record<string, string>;
}

export interface EnvironmentInput {
  host: NodeJS.ProcessEnv;
  paths: SpacePaths;
  project: string;
  tools: ToolEnvironment[];
  /** "env" from winspace.yaml. */
  configured: Record<string, string>;
  /** Folder with the allowed modules of Windows. Default: all of them. */
  systemModules?: string;
  platform?: NodeJS.Platform;
}

/**
 * Everything a space gets from the computer. Programs of Windows need these variables;
 * all others stay outside, above all PATH and PSModulePath.
 */
const FROM_WINDOWS = [
  "ALLUSERSPROFILE", "CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432", "COMPUTERNAME", "ComSpec",
  "LOGONSERVER", "NUMBER_OF_PROCESSORS", "OS", "PATHEXT", "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER",
  "PROCESSOR_LEVEL", "PROCESSOR_REVISION", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "PUBLIC",
  "SESSIONNAME", "SystemDrive", "SystemRoot", "USERDOMAIN", "USERNAME", "windir",
];
const FROM_USER = ["ALL_PROXY", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"];

/** Builds the variables of a space from scratch, see section 8 of the technical plan. */
export function buildEnvironment({ host, paths, project, tools, configured, systemModules, platform = process.platform }: EnvironmentInput): Record<string, string> {
  const windows = platform === "win32";
  const p = windows ? path.win32 : path.posix;
  const env = new Variables(windows);

  const allowed = new Set([...FROM_WINDOWS, ...FROM_USER].map((n) => n.toUpperCase()));
  for (const [name, value] of Object.entries(host)) {
    if (value !== undefined && allowed.has(name.toUpperCase())) env.set(name, value);
  }

  env.set("USERPROFILE", paths.home);
  env.set("HOME", paths.home);
  if (windows) {
    const drive = p.parse(paths.home).root.replace(/\\$/, "");
    env.set("HOMEDRIVE", drive);
    env.set("HOMEPATH", paths.home.slice(drive.length));
  }
  env.set("APPDATA", p.join(paths.home, "AppData", "Roaming"));
  env.set("LOCALAPPDATA", p.join(paths.home, "AppData", "Local"));
  env.set("TEMP", paths.temp);
  env.set("TMP", paths.temp);
  if (!windows) env.set("TMPDIR", paths.temp);

  env.set("npm_config_cache", p.join(paths.cache, "npm"));
  env.set("npm_config_prefix", p.join(paths.home, "npm"));
  env.set("PIP_CACHE_DIR", p.join(paths.cache, "pip"));
  env.set("PSModuleAnalysisCachePath", p.join(paths.cache, "ModuleAnalysisCache"));

  if (windows) env.set("PSModulePath", `${paths.modules};${systemModules ?? windowsModules(env.get("SystemRoot"))}`);
  for (const tool of tools) for (const [name, value] of Object.entries(tool.variables)) env.set(name, value);

  const root = env.get("SystemRoot") ?? "C:\\Windows";
  const system = windows
    ? [p.join(root, "System32"), root, p.join(root, "System32", "Wbem"), p.join(root, "System32", "WindowsPowerShell", "v1.0"), p.join(root, "System32", "OpenSSH")]
    : ["/usr/bin", "/bin"];
  env.set("PATH", [
    p.join(project, ".venv", windows ? "Scripts" : "bin"),
    p.join(project, "node_modules", ".bin"),
    ...tools.flatMap((t) => t.path),
    ...system,
  ].join(p.delimiter));

  env.set("WINSPACE", paths.root);
  env.set("WINSPACE_PROJECT", project);
  const placeholders: Record<string, string> = { project, space: paths.root };
  for (const [name, value] of Object.entries(configured)) {
    env.set(name, value.replace(/\$\{([^}]*)\}/g, (all, key: string) => placeholders[key] ?? all));
  }
  return env.toObject();
}

/**
 * Module folder of Windows PowerShell 5.1, deliberately written with "\\.\\". If 5.1 finds
 * its own folder in PSModulePath, it adds the folders of the computer. It does not
 * recognize this spelling and leaves the variable as it is. This also covers every 5.1 that
 * is started later from a space. See P01 in docs/problems.md.
 */
export function windowsModules(systemRoot = "C:\\Windows"): string {
  return `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\.\\Modules`;
}

/** Windows treats "Path" and "PATH" as the same variable, so only one may be passed on. */
class Variables {
  readonly #ignoreCase: boolean;
  readonly #values = new Map<string, { name: string; value: string }>();

  constructor(ignoreCase: boolean) {
    this.#ignoreCase = ignoreCase;
  }

  #key(name: string): string {
    return this.#ignoreCase ? name.toUpperCase() : name;
  }

  set(name: string, value: string): void {
    this.#values.set(this.#key(name), { name, value });
  }

  get(name: string): string | undefined {
    return this.#values.get(this.#key(name))?.value;
  }

  toObject(): Record<string, string> {
    return Object.fromEntries([...this.#values.values()].map((v) => [v.name, v.value]));
  }
}

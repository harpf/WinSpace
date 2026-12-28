import { Ajv, type ErrorObject, type ValidateFunction } from "ajv";
import { isMap, isPair, isScalar, LineCounter, parseDocument, type Document, type Node } from "yaml";
import schema from "../../../schema/winspace.schema.json" with { type: "json" };
import { combinationsOf, MAX_COMBINATIONS } from "./matrix.ts";
import { profileSchema } from "./profileSchema.ts";
import { parseCleanPath, parseProjectPath } from "./projectPath.ts";
import { OLDEST_PYTHON } from "./python.ts";
import { compareVersions } from "./versions.ts";

export const CONFIG_FILE = "winspace.yaml";
/** Name of the built-in repository. */
export const GALLERY = "PSGallery";
/** WinSpace supports only the newest generation of Pester, decision 17 of the technical plan. */
export const PESTER_MAJOR = "6";
/** For messages and new files. */
export const PESTER_EXAMPLE = "6.3.0";

export type ModuleSource = { kind: "repository"; repository: string } | { kind: "path"; path: string };

export interface ModuleDependency {
  name: string;
  version: string;
  source: ModuleSource;
}

export interface Config {
  name: string;
  autostart: boolean;
  tools: { powershell: string[]; node?: string; python?: string; git?: string };
  powershell: {
    module?: string;
    tests?: string;
    systemModules: "all" | string[];
    repositories: Record<string, string>;
    dependencies: ModuleDependency[];
    /** Names as under "dependencies". Without "powershell", tests use the versions under "tools". */
    testMatrix: { powershell?: string[]; dependencies: Record<string, string[]> };
  };
  clean: string[];
  env: Record<string, string>;
  setup: string[];
  tasks: Record<string, string>;
}

/** Lines and columns count from 0, as in VS Code. */
export interface ConfigProblem {
  message: string;
  start: { line: number; column: number };
  end: { line: number; column: number };
}

export type ConfigResult = { config: Config; problems: [] } | { config: undefined; problems: ConfigProblem[] };

/** Shape after the schema check. */
interface RawConfig {
  name: string;
  space?: { autostart?: boolean };
  tools?: { powershell?: string[]; node?: string; python?: string; git?: string };
  powershell?: {
    module?: string;
    tests?: string;
    systemModules?: "all" | string[];
    repositories?: Record<string, string>;
    dependencies?: Record<string, string | { version: string; repository?: string; path?: string }>;
    testMatrix?: { powershell?: string[]; dependencies?: Record<string, string[]> };
  };
  clean?: string[];
  env?: Record<string, string>;
  setup?: string[];
  tasks?: Record<string, string>;
}

/** A problem at an entry. If a profile does not contain the entry, it comes from winspace.yaml. */
export function problemAt(text: string, path: (string | number)[], message: string): ConfigProblem {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false, version: "1.2" });
  const at = (offset: number) => {
    const p = lines.linePos(Math.min(offset, text.length));
    return { line: Math.max(0, p.line - 1), column: Math.max(0, p.col - 1) };
  };
  const [from, to] = locate(doc, path, typeof path.at(-1) === "number" ? "value" : "key");
  return { message: doc.hasIn(path) ? message : `In ${CONFIG_FILE}: ${message}`, start: at(from), end: at(Math.max(to, from)) };
}

type Path = (string | number)[];
/** "key" marks the name of an entry, "value" its content. */
type Report = (path: Path, message: string, target?: "key" | "value") => void;

const ajv = new Ajv({ allErrors: true, allowUnionTypes: true, verbose: true, keywords: ["x-expected", "x-planned"] });
const validate = ajv.compile<RawConfig>(schema);
/** A profile has no name of its own; the file name is its name. */
type RawProfile = Omit<RawConfig, "name" | "space">;
const validateProfile = ajv.compile<RawProfile>(profileSchema(schema));

/** Reads winspace.yaml. Reports all problems at once, each with its position. */
export function parseConfig(text: string): ConfigResult {
  const { raw, report, finish } = read(text, validate);
  if (raw) checkRules(raw, report);
  const problems = finish();
  return raw && problems.length === 0 ? { config: toConfig(raw), problems: [] } : { config: undefined, problems };
}

/**
 * Reads a profile, which contains only the differences to winspace.yaml. Entries of groups
 * are replaced one by one, lists and single values as a whole; null removes an entry.
 */
export function parseProfile(text: string, baseText: string): ConfigResult {
  const removals: Path[] = [];
  const { raw, doc, report, finish } = read(text, validateProfile, removals);
  const base = read(baseText, validate);
  if (base.raw) checkRules(base.raw, base.report);
  if (!base.raw || base.finish().length > 0) {
    if (raw) report([], `${CONFIG_FILE} has errors. Correct them first, because this profile builds on it.`);
    return { config: undefined, problems: finish() };
  }
  if (!raw) return { config: undefined, problems: finish() };

  const merged = mergeGroups({ ...base.raw }, { ...raw }) as unknown as RawConfig;
  for (const path of removals) {
    let group: unknown = merged;
    for (const step of path.slice(0, -1)) group = isGroup(group) ? group[sameName(group, String(step)) ?? ""] : undefined;
    const name = String(path.at(-1));
    const key = isGroup(group) ? sameName(group, name) : undefined;
    if (isGroup(group) && key !== undefined) delete group[key];
    else report(path, `"${path.join(".")}" is not in ${CONFIG_FILE}, so it cannot be removed.`, "key");
  }
  checkRules(merged, (path, message, target) => report(path, doc.hasIn(path) ? message : `Together with ${CONFIG_FILE}: ${message}`, target));
  const problems = finish();
  return problems.length === 0 ? { config: toConfig(merged), problems: [] } : { config: undefined, problems };
}

type Group = Record<string, unknown>;
const isGroup = (value: unknown): value is Group => typeof value === "object" && value !== null && !Array.isArray(value);
/** Windows does not distinguish upper and lower case in the names of modules and variables. */
const sameName = (group: Group, name: string) => Object.keys(group).find((k) => k.toLowerCase() === name.toLowerCase());

/** A module with a source is one entry, so that its parts are never mixed. */
function mergeGroups(base: Group, changes: Group, depth = 0, inMatrix = false): Group {
  const result: Group = { ...base };
  for (const [name, value] of Object.entries(changes)) {
    const key = sameName(result, name);
    const old = key === undefined ? undefined : result[key];
    if (key !== undefined) delete result[key];
    // Depth 0: tools, powershell, env ...; depth 1: powershell.dependencies ...
    result[name] = (depth < 2 || inMatrix) && isGroup(value) ? mergeGroups(isGroup(old) ? old : {}, value, depth + 1, inMatrix || (depth === 1 && name === "testMatrix")) : value;
  }
  return result;
}

/** Takes entries without a value out of the groups and returns where they were. */
function takeRemovals(value: unknown, path: Path, removals: Path[]): void {
  if (!isGroup(value)) return;
  for (const [name, child] of Object.entries(value)) {
    const at = [...path, name];
    // At the top level and inside a module, an empty entry is a mistake
    const inMatrix = path[0] === "powershell" && path[1] === "testMatrix";
    if (child === null && (path.length === 1 || (path.length === 2 && path[0] === "powershell") || inMatrix)) {
      removals.push(at);
      delete value[name];
    } else if (path.length < 2 || inMatrix) takeRemovals(child, at, removals);
  }
}

interface Read<T> {
  /** Undefined if the file does not follow the schema. */
  raw: T | undefined;
  doc: Document.Parsed;
  report: Report;
  /** All problems reported so far, in the order of the file. */
  finish: () => ConfigProblem[];
}

function read<T>(text: string, valid: ValidateFunction<T>, removals?: Path[]): Read<T> {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, prettyErrors: false, version: "1.2" });
  const problems: ConfigProblem[] = [];
  const position = (offset: number) => {
    const p = lines.linePos(Math.min(offset, text.length));
    return { line: Math.max(0, p.line - 1), column: Math.max(0, p.col - 1) };
  };
  const add = (from: number, to: number, message: string) => {
    problems.push({ message, start: position(from), end: position(Math.max(to, from)) });
  };
  const report: Report = (path, message, target = "value") => {
    const [from, to] = locate(doc, path, target);
    add(from, to, message);
  };

  for (const e of [...doc.errors, ...doc.warnings]) add(e.pos[0], e.pos[1], e.message);
  const finish = () => problems.sort((a, b) => a.start.line - b.start.line || a.start.column - b.start.column);
  const failed: Read<T> = { raw: undefined, doc, report, finish };
  if (problems.length > 0) return failed;
  if (doc.contents === null) {
    add(0, 0, "The file is empty.");
    return failed;
  }

  let raw: unknown;
  try {
    raw = doc.toJS({ maxAliasCount: 100 });
  } catch (e) {
    add(0, 0, e instanceof Error ? e.message : String(e));
    return failed;
  }
  if (removals) takeRemovals(raw, [], removals);
  if (valid(raw)) return { ...failed, raw };
  for (const e of valid.errors ?? []) describe(e, report);
  return failed;
}

/** Finds the text of an entry. Falls back to the closest parent that exists. */
function locate(doc: Document.Parsed, path: Path, target: "key" | "value"): [number, number] {
  let node: unknown = doc.contents;
  let range: [number, number] = [0, 0];
  for (const [i, step] of path.entries()) {
    const last = i === path.length - 1;
    if (isMap(node)) {
      const pair = node.items.find((p) => isPair(p) && isScalar(p.key) && String(p.key.value) === String(step));
      if (!pair) break;
      const key = rangeOf(pair.key);
      const value = rangeOf(pair.value);
      // For maps and lists the name is a better place than the whole block
      range = (last && target === "key") || !isScalar(pair.value) ? (key ?? value ?? range) : (value ?? key ?? range);
      node = pair.value;
    } else if (node && typeof node === "object" && "items" in node && Array.isArray(node.items)) {
      node = node.items[Number(step)];
      range = rangeOf(node) ?? range;
    } else break;
  }
  return range;
}

function rangeOf(node: unknown): [number, number] | undefined {
  const range = (node as Node | null)?.range;
  return range ? [range[0], range[1]] : undefined;
}

function describe(e: ErrorObject, report: Report): void {
  // Paths such as /tools/node; "~1" and "~0" stand for "/" and "~"
  const path: Path = e.instancePath.split("/").slice(1).map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
  const name = path.length > 0 ? `"${path.join(".")}"` : "The file";
  const params = e.params as Record<string, unknown>;
  const expected = (e.parentSchema as { "x-expected"?: string } | undefined)?.["x-expected"];
  const isVersion = /version|tools/i.test(e.schemaPath + path.join("/"));
  switch (e.keyword) {
    case "if": // Only says that "then" or "else" failed, which is reported itself
    case "propertyNames":
      if (e.keyword === "if") return;
      return report([...path, String(params.propertyName)], `"${String(params.propertyName)}" is not a valid name here.`, "key");
    case "additionalProperties": {
      const unknown = String(params.additionalProperty);
      const known = Object.keys((e.parentSchema as { properties?: object } | undefined)?.properties ?? {});
      const similar = closest(unknown, known);
      return report([...path, unknown], `Unknown entry "${unknown}".${similar ? ` Did you mean "${similar}"?` : ` Allowed: ${known.join(", ")}.`}`, "key");
    }
    case "required":
      return report(path, `${name} needs the entry "${String(params.missingProperty)}".`, "key");
    case "const":
      return report(path, `${name} must be ${JSON.stringify(params.allowedValue)}. This version of WinSpace does not know another format.`);
    case "enum":
      return report(path, `${name} must be "all" or a list of module names.`);
    case "type":
      if (typeof e.data === "number" && String(params.type).includes("string")) {
        const hint = isVersion ? " YAML reads 3.10 without quotes as 3.1." : "";
        return report(path, `${name} must be in quotes: "${String(e.data)}".${hint}`);
      }
      return report(path, `${name} must be ${typeName(params.type)}.`);
    case "pattern":
      // Names are reported by "propertyNames"
      if (e.propertyName !== undefined) return;
      return report(path, `${name} is ${JSON.stringify(e.data)}, but must be ${expected ?? "different"}.`);
    case "uniqueItems":
      return report([...path, Number(params.i)], `${name} contains the same entry twice.`);
    case "minItems":
      return report(path, `${name} must not be empty.`);
    default:
      return report(path, `${name} ${e.message ?? "is not valid"}.`);
  }
}

function typeName(type: unknown): string {
  const names: Record<string, string> = { object: "a group of entries", array: "a list", string: "a text", boolean: "true or false" };
  return String(type).split(",").map((t) => names[t] ?? t).join(" or ");
}

/** Closest known name with at most two changed letters. */
function closest(word: string, known: string[]): string | undefined {
  let best: string | undefined;
  let distance = 3;
  for (const k of known) {
    const d = editDistance(word.toLowerCase(), k.toLowerCase());
    if (d < distance && d < k.length) [best, distance] = [k, d];
  }
  return best;
}

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length] ?? 0;
}

/** Rules that a schema cannot express. */
function checkRules(raw: RawConfig, report: Report): void {
  const inside = (path: Path, value: string | undefined) => {
    if (value === undefined) return;
    const r = parseProjectPath(value);
    // "." is fine for reading, but not for deleting
    if ("reason" in r && !/^\.?[\\/]?$/.test(value.trim())) report(path, `"${path.join(".")}" ${r.reason}.`);
  };
  const python = raw.tools?.python;
  if (python !== undefined && compareVersions(python, OLDEST_PYTHON) < 0) report(["tools", "python"], `WinSpace supports Python from ${OLDEST_PYTHON.replace(/\.0$/, "")}, but not ${python}.`);
  const ps = raw.powershell;
  const seven = (raw.tools?.powershell ?? []).flatMap((v, i) => (v.startsWith("7") ? [i] : []));
  if (seven[1] !== undefined) report(["tools", "powershell", seven[1]], "Only one version of PowerShell 7 is possible here. To test with several, use \"powershell.testMatrix\".");
  if (ps && !raw.tools?.powershell) report(["powershell"], "\"powershell\" needs a version under \"tools.powershell\".", "key");
  inside(["powershell", "module"], ps?.module);
  inside(["powershell", "tests"], ps?.tests);

  raw.clean?.forEach((value, i) => {
    const r = parseCleanPath(value);
    if ("reason" in r) report(["clean", i], `"${value}" cannot be cleaned: it ${r.reason}.`);
  });

  // cmd.exe would silently leave out everything after the first line
  const oneLine = (path: Path, command: string) => {
    if (/[\r\n]/.test(command.trim())) report(path, "A command must be on one line. Use several entries, \"&&\", or a script.");
  };
  raw.setup?.forEach((command, i) => oneLine(["setup", i], command));
  for (const [name, command] of Object.entries(raw.tasks ?? {})) oneLine(["tasks", name], command);

  const repositories = Object.keys(ps?.repositories ?? {});
  uniqueNames(repositories, ["powershell", "repositories"], report);
  for (const r of repositories) {
    const wrong = wrongAddress(ps?.repositories?.[r] ?? "");
    if (wrong !== undefined) report(["powershell", "repositories", r], `The address of "${r}" ${wrong}`);
    if (r.toLowerCase() === GALLERY.toLowerCase()) report(["powershell", "repositories", r], `"${r}" is the name of the built-in PowerShell Gallery.`, "key");
  }
  const dependencies = ps?.dependencies ?? {};
  uniqueNames(Object.keys(dependencies), ["powershell", "dependencies"], report);
  for (const [name, d] of Object.entries(dependencies)) {
    const version = typeof d === "string" ? d : d.version;
    if (name.toLowerCase() === "pester" && version.split(".")[0] !== PESTER_MAJOR) {
      report(["powershell", "dependencies", name, ...(typeof d === "string" ? [] : ["version"])], `WinSpace supports only Pester ${PESTER_MAJOR}, for example "${PESTER_EXAMPLE}", but not ${version}.`);
    }
    if (typeof d === "string") continue;
    const at = ["powershell", "dependencies", name];
    if (d.path !== undefined && d.repository !== undefined) report(at, `"${name}" can have either "path" or "repository", not both.`, "key");
    const repository = d.repository;
    if (repository !== undefined && ![GALLERY, ...repositories].some((r) => r.toLowerCase() === repository.toLowerCase())) {
      report([...at, "repository"], `The repository "${repository}" is not listed under "powershell.repositories".`);
    }
  }

  const matrix = Object.entries(ps?.testMatrix?.dependencies ?? {});
  uniqueNames(matrix.map(([n]) => n), ["powershell", "testMatrix", "dependencies"], report);
  for (const [name, versions] of matrix) {
    const at = ["powershell", "testMatrix", "dependencies", name];
    if (sameName(dependencies, name) === undefined) report(at, `"${name}" is not listed under "powershell.dependencies". Add it there with the version for terminals.`, "key");
    if (name.toLowerCase() !== "pester") continue;
    versions.forEach((v, i) => {
      if (v.split(".")[0] !== PESTER_MAJOR) report([...at, i], `WinSpace supports only Pester ${PESTER_MAJOR}, for example "${PESTER_EXAMPLE}", but not ${v}.`);
    });
  }
  if (ps?.testMatrix) {
    const count = combinationsOf(toConfig(raw)).length;
    if (count > MAX_COMBINATIONS) report(["powershell", "testMatrix"], `This matrix has ${count} combinations, but at most ${MAX_COMBINATIONS} are possible.`, "key");
  }

  uniqueNames(Object.keys(raw.env ?? {}), ["env"], report);
  for (const [name, value] of Object.entries(raw.env ?? {})) {
    for (const [placeholder, inner] of value.matchAll(/\$\{([^}]*)\}/g)) {
      if (inner !== "project" && inner !== "space") report(["env", name], `Unknown placeholder "${placeholder}". Possible are \${project} and \${space}.`);
    }
  }
}

function wrongAddress(address: string): string | undefined {
  if (!/^[a-z][a-z0-9+.-]+:\/\//i.test(address)) return undefined;
  if (!/^https?:/i.test(address) || !URL.canParse(address)) return "must begin with https:// or be a folder.";
  const { username, password, search, hash } = new URL(address);
  if (username !== "" || password !== "") return "must not contain a login, because this file is part of the project.";
  return search !== "" || hash !== "" ? "must not contain \"?\" or \"#\"." : undefined;
}

/** Windows does not distinguish upper and lower case in these names. */
function uniqueNames(names: string[], path: Path, report: Report): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name.toLowerCase())) report([...path, name], `"${name}" is listed twice. Upper and lower case do not make a difference.`, "key");
    seen.add(name.toLowerCase());
  }
}

function toConfig(raw: RawConfig): Config {
  const ps = raw.powershell ?? {};
  const repositories = ps.repositories ?? {};
  // Use the spelling from the list, so that later lookups are exact
  const spelling = (name: string) => [GALLERY, ...Object.keys(repositories)].find((r) => r.toLowerCase() === name.toLowerCase()) ?? name;
  return {
    name: raw.name,
    autostart: raw.space?.autostart ?? true,
    tools: { ...raw.tools, powershell: raw.tools?.powershell ?? [] },
    powershell: {
      ...(ps.module !== undefined && { module: ps.module }),
      ...(ps.tests !== undefined && { tests: ps.tests }),
      systemModules: ps.systemModules ?? "all",
      repositories,
      dependencies: Object.entries(ps.dependencies ?? {}).map(([name, d]) => {
        if (typeof d === "string") return { name, version: d, source: { kind: "repository", repository: GALLERY } };
        const source: ModuleSource = d.path !== undefined ? { kind: "path", path: d.path } : { kind: "repository", repository: spelling(d.repository ?? GALLERY) };
        return { name, version: d.version, source };
      }),
      testMatrix: {
        ...(ps.testMatrix?.powershell && { powershell: ps.testMatrix.powershell }),
        dependencies: Object.fromEntries(Object.entries(ps.testMatrix?.dependencies ?? {}).map(([name, versions]) => [sameName(ps.dependencies ?? {}, name) ?? name, versions])),
      },
    },
    clean: raw.clean ?? [],
    env: raw.env ?? {},
    setup: (raw.setup ?? []).map((command) => command.trim()),
    tasks: raw.tasks ?? {},
  };
}

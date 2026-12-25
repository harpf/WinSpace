import { Ajv, type ErrorObject } from "ajv";
import { isMap, isPair, isScalar, LineCounter, parseDocument, type Document, type Node } from "yaml";
import schema from "../../../schema/winspace.schema.json" with { type: "json" };
import { parseCleanPath, parseProjectPath } from "./projectPath.ts";

export const CONFIG_FILE = "winspace.yaml";
/** Name of the built-in repository. */
export const GALLERY = "PSGallery";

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
  };
  clean?: string[];
  env?: Record<string, string>;
  setup?: string[];
  tasks?: Record<string, string>;
}

type Path = (string | number)[];
/** "key" marks the name of an entry, "value" its content. */
type Report = (path: Path, message: string, target?: "key" | "value") => void;

const validate = new Ajv({ allErrors: true, allowUnionTypes: true, verbose: true, keywords: ["x-expected"] }).compile<RawConfig>(schema);

/** Reads winspace.yaml. Reports all problems at once, each with its position. */
export function parseConfig(text: string): ConfigResult {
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
  if (problems.length > 0) return { config: undefined, problems };
  if (doc.contents === null) return { config: undefined, problems: [{ message: "The file is empty.", start: position(0), end: position(0) }] };

  let raw: unknown;
  try {
    raw = doc.toJS({ maxAliasCount: 100 });
  } catch (e) {
    add(0, 0, e instanceof Error ? e.message : String(e));
    return { config: undefined, problems };
  }
  if (!validate(raw)) {
    for (const e of validate.errors ?? []) describe(e, report);
  } else {
    checkRules(raw, report);
    if (problems.length === 0) return { config: toConfig(raw), problems: [] };
  }
  problems.sort((a, b) => a.start.line - b.start.line || a.start.column - b.start.column);
  return { config: undefined, problems };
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
  const ps = raw.powershell;
  const seven = (raw.tools?.powershell ?? []).flatMap((v, i) => (v.startsWith("7") ? [i] : []));
  if (seven[1] !== undefined) report(["tools", "powershell", seven[1]], "Only one version of PowerShell 7 is possible.");
  if (ps && !raw.tools?.powershell) report(["powershell"], "\"powershell\" needs a version under \"tools.powershell\".", "key");
  inside(["powershell", "module"], ps?.module);
  inside(["powershell", "tests"], ps?.tests);

  raw.clean?.forEach((value, i) => {
    const r = parseCleanPath(value);
    if ("reason" in r) report(["clean", i], `"${value}" cannot be cleaned: it ${r.reason}.`);
  });

  const repositories = Object.keys(ps?.repositories ?? {});
  uniqueNames(repositories, ["powershell", "repositories"], report);
  for (const r of repositories) {
    if (r.toLowerCase() === GALLERY.toLowerCase()) report(["powershell", "repositories", r], `"${r}" is the name of the built-in PowerShell Gallery.`, "key");
  }
  const dependencies = ps?.dependencies ?? {};
  uniqueNames(Object.keys(dependencies), ["powershell", "dependencies"], report);
  for (const [name, d] of Object.entries(dependencies)) {
    if (typeof d === "string") continue;
    const at = ["powershell", "dependencies", name];
    if (d.path !== undefined && d.repository !== undefined) report(at, `"${name}" can have either "path" or "repository", not both.`, "key");
    const repository = d.repository;
    if (repository !== undefined && ![GALLERY, ...repositories].some((r) => r.toLowerCase() === repository.toLowerCase())) {
      report([...at, "repository"], `The repository "${repository}" is not listed under "powershell.repositories".`);
    }
  }

  uniqueNames(Object.keys(raw.env ?? {}), ["env"], report);
  for (const [name, value] of Object.entries(raw.env ?? {})) {
    for (const [placeholder, inner] of value.matchAll(/\$\{([^}]*)\}/g)) {
      if (inner !== "project" && inner !== "space") report(["env", name], `Unknown placeholder "${placeholder}". Possible are \${project} and \${space}.`);
    }
  }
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
    },
    clean: raw.clean ?? [],
    env: raw.env ?? {},
    setup: raw.setup ?? [],
    tasks: raw.tasks ?? {},
  };
}

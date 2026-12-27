import { isDeepStrictEqual } from "node:util";
import { isMap, parseDocument } from "yaml";
import { GALLERY } from "./config.ts";
import { removeEntry, setDependency, setEntry, setModule } from "./edit.ts";
import { WinSpaceError } from "./errors.ts";
import { problemsOf, type Rules } from "./rules.ts";
import type { FormChange, FormPath, FormState, Origin } from "./formTypes.ts";

type Group = Record<string, unknown>;
const group = (value: unknown): Group => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Group) : {});
const textOf = (value: unknown) => (typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : "");

function read(text: string): Group | undefined {
  const doc = parseDocument(text);
  return doc.errors.length > 0 || (doc.contents !== null && !isMap(doc.contents)) ? undefined : group(doc.toJS());
}

/** Entry of a group without regard to upper and lower case. */
function entry(from: Group, path: string[]): { found: boolean; value: unknown } {
  let value: unknown = from;
  for (const name of path) {
    const parent = group(value);
    const key = Object.keys(parent).find((k) => k.toLowerCase() === name.toLowerCase());
    if (key === undefined) return { found: false, value: undefined };
    value = parent[key];
  }
  return { found: true, value };
}

/** Content of the form. Shows files with mistakes too, as far as they are readable. "base" is the text of winspace.yaml for a profile. */
export function readForm(text: string, { file, base, sevens = [], manifests = [], systemNames = [], rules = {} }: { systemNames?: string[]; rules?: Rules; file: string; base?: string; sevens?: string[]; manifests?: string[] }): FormState {
  const own = read(text);
  const below = base === undefined ? {} : read(base) ?? {};
  const all = own ?? {};
  const field = <T>(path: FormPath, convert: (value: unknown) => T): { value: T; origin: Origin } => {
    const [mine, other] = [entry(all, path), entry(below, path)];
    if (mine.found && mine.value === null && base !== undefined) return { value: convert(undefined), origin: "removed" };
    return mine.found || base === undefined ? { value: convert(mine.value), origin: "own" } : { value: convert(other.value), origin: "base" };
  };
  /** Names of a group from both files, those of winspace.yaml first. */
  const names = (path: string[]) => {
    const result = Object.keys(group(entry(below, path).value));
    for (const n of Object.keys(group(entry(all, path).value))) if (!result.some((r) => r.toLowerCase() === n.toLowerCase())) result.push(n);
    return result;
  };
  const pairs = (path: [string, ...string[]]) => names(path).map((name) => {
    const { value, origin } = field([...path, name], textOf);
    return { name, value: origin === "removed" ? textOf(entry(below, [...path, name]).value) : value, origin };
  });
  const versions = (value: unknown) => (Array.isArray(value) ? value.map(textOf).filter(Boolean) : []);
  const shells = field(["tools", "powershell"], versions);
  const known = new Set(["version", "name", "space.autostart", "tools.powershell", "powershell.module", "powershell.tests", "powershell.systemModules", "powershell.dependencies", "powershell.repositories", "powershell.testMatrix", "env"]);
  const others = Object.entries(all).flatMap(([name, value]) => (["space", "tools", "powershell"].includes(name) ? Object.keys(group(value)).map((k) => `${name}.${k}`) : [name])).filter((n) => !known.has(n));
  const version = (value: unknown) => textOf(typeof value === "object" ? group(value).version : value);
  return {
    file, isProfile: base !== undefined,
    ...(own === undefined && { broken: problemsOf(text, base, rules)[0]?.message ?? "The file cannot be read." }),
    problems: problemsOf(text, base, rules).map((p) => ({ message: p.message, line: p.start.line })),
    name: textOf(all.name),
    autostart: entry(all, ["space", "autostart"]).value !== false,
    shells,
    sevens: [...new Set([...shells.value.filter((v) => v !== "5.1"), ...sevens])],
    module: field(["powershell", "module"], textOf),
    tests: field(["powershell", "tests"], textOf),
    systemModules: field(["powershell", "systemModules"], (v) => (Array.isArray(v) ? versions(v) : "all" as const)),
    systemNames,
    manifests,
    modules: names(["powershell", "dependencies"]).map((name) => {
      const path: FormPath = ["powershell", "dependencies", name];
      const { value, origin } = field(path, (v) => v);
      const old = entry(below, path);
      const shown = origin === "removed" ? old.value : value;
      const { path: folder, repository } = group(shown);
      const before = origin === "own" && old.found ? version(old.value) : "";
      return { name, version: version(shown), origin, folder: textOf(folder) !== "", source: textOf(folder) || (textOf(repository).toLowerCase() === GALLERY.toLowerCase() ? "" : textOf(repository)), ...(before !== "" && before !== version(shown) && { before }) };
    }),
    matrix: {
      powershell: field(["powershell", "testMatrix", "powershell"], versions),
      modules: names(["powershell", "dependencies"]).filter((n) => field(["powershell", "dependencies", n], () => "").origin !== "removed")
        .map((name) => ({ name, versions: field(["powershell", "testMatrix", "dependencies", name], versions) })),
    },
    repositories: pairs(["powershell", "repositories"]),
    env: pairs(["env"]),
    others,
  };
}

const FIXED = ["name", "space.autostart", "tools.powershell", "powershell.module", "powershell.tests", "powershell.systemModules", "powershell.testMatrix.powershell"];

/** Only entries that the form shows. Everything else is refused, whatever the form sends. */
function check(change: FormChange): void {
  const { path } = change;
  const joined = path.join(".");
  const free = (path.length === 2 && path[0] === "env") || (path.length === 3 && path[0] === "powershell" && (path[1] === "dependencies" || path[1] === "repositories"))
    || (path.length === 4 && joined.startsWith("powershell.testMatrix.dependencies."));
  if (!path.every((p) => typeof p === "string" && p !== "") || !(FIXED.includes(joined) || free)) throw new WinSpaceError("CONFIG_INVALID", `"${joined}" cannot be changed in the form.`);
}

/** Text after a change. A change that would cause a new mistake is refused with its message. */
export function applyForm(text: string, change: FormChange, base?: string, rules: Rules = {}): string {
  check(change);
  const { path } = change;
  const below = base === undefined ? undefined : entry(read(base) ?? {}, path);
  const remove = () => (below?.found ? setEntry(text, path, null) : removeEntry(text, path));
  let after: string;
  if (change.op === "reset") after = removeEntry(text, path);
  else if (change.op === "remove") after = remove();
  else {
    const value = typeof change.value === "string" && path[0] !== "env" ? change.value.trim() : change.value;
    // A profile contains only differences
    if (below?.found && isDeepStrictEqual(below.value, value)) after = removeEntry(text, path);
    else if ((value === "" && path[0] === "powershell") || (path[1] === "testMatrix" && Array.isArray(value) && value.length === 0)) after = remove();
    else if (path[1] === "dependencies" && typeof value === "object" && !Array.isArray(value)) after = setModule(text, path[2] ?? "", value);
    else if (path[1] === "dependencies" && typeof value === "string") after = setDependency(text, path[2] ?? "", value);
    // "all" is the default and needs no entry
    else if (value === "all" && path[1] === "systemModules" && !below?.found) after = removeEntry(text, path);
    // "true" is the default and needs no entry
    else if (value === true && !entry(read(text) ?? {}, path).found) after = text;
    else after = setEntry(text, path, value);
  }
  const old = new Set(problemsOf(text, base, rules).map((p) => p.message));
  const added = problemsOf(after, base, rules).find((p) => !old.has(p.message));
  if (added) throw new WinSpaceError("CONFIG_INVALID", added.message);
  return after;
}


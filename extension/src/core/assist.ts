import { ownVersions } from "./edit.ts";
import schema from "../../../schema/winspace.schema.json" with { type: "json" };
import { profileSchema } from "./profileSchema.ts";

/**
 * Help while winspace.yaml or a profile is being written. The text is usually not valid
 * YAML at that moment, so the position is found by indentation and not with the parser.
 */

export interface Place {
  kind: "key" | "value";
  /** For a key its parents, for a value also its own key. */
  path: string[];
  /** Item of a list, in [...] or after "-". */
  item: boolean;
  /** Part of the line that a suggestion replaces. */
  start: number;
  end: number;
  /** Text from "start" to the cursor, without quotes. */
  typed: string;
  /** Other keys of the same group. */
  siblings: string[];
  /** The key already has a colon. */
  complete: boolean;
}

const KEY = /^(\s*)("[^"]*"|'[^']*'|[^\s#'"[\]{},-][^:#]*?)\s*:(?=\s|$)/;
const unquote = (text: string) => text.trim().replace(/^["']|["']$/g, "");
const indentOf = (line: string) => line.length - line.trimStart().length;
const isContent = (line: string) => /^\s*[^\s#]/.test(line);
const linesOf = (text: string) => text.split("\n").map((l) => l.replace(/\r$/, ""));

/** Finds out what belongs at this position. Undefined in comments and where nothing can be said. */
export function placeAt(text: string, line: number, column: number): Place | undefined {
  const lines = linesOf(text);
  const current = lines[line] ?? "";
  const before = current.slice(0, column);
  if (/(^|\s)#/.test(before.replace(/"[^"]*"|'[^']*'/g, (m) => "x".repeat(m.length)))) return undefined;

  const dash = /^(\s*)-(\s+|$)/.exec(current);
  if (dash && column > (dash[1] ?? "").length) {
    // A list may be as far to the left as its key
    return { ...scalarAt(current, dash[0].length, column), kind: "value", item: true, path: parentsOf(lines, line, (dash[1] ?? "").length + 1), siblings: [], complete: false };
  }
  const key = KEY.exec(current);
  const indent = key || current.trim() !== "" ? indentOf(current) : column;
  const parents = parentsOf(lines, line, indent);
  if (!key || column <= key[0].length - 1) {
    const end = key ? (key[1] ?? "").length + (key[2] ?? "").length : Math.max(column, current.trimEnd().length);
    const start = Math.min(indent, column);
    return { kind: "key", path: parents, item: false, start, end, typed: unquote(current.slice(start, column)), siblings: siblingsOf(lines, line, indent), complete: key !== null };
  }
  const path = [...parents, unquote(key[2] ?? "")];
  const from = key[0].length;
  const first = /\S/.exec(current.slice(from));
  const at = from + (first?.index ?? 0);
  if (first?.[0] === "{" && column > at) return insideBraces(current, at, column, path);
  if (first?.[0] === "[" && column > at) {
    const start = Math.max(current.lastIndexOf("[", column - 1), current.lastIndexOf(",", column - 1)) + 1;
    return { ...scalarAt(current, start, column, /[,\]]/), kind: "value", item: true, path, siblings: [], complete: false };
  }
  return { ...scalarAt(current, from, column), kind: "value", item: false, path, siblings: [], complete: false };
}

/** { version: "1.0", repository: company } */
function insideBraces(line: string, open: number, column: number, path: string[]): Place {
  const start = Math.max(open, line.lastIndexOf(",", column - 1)) + 1;
  const part = line.slice(start, column);
  const pair = /^\s*([A-Za-z]+)\s*:/.exec(part);
  if (pair) return { ...scalarAt(line, start + pair[0].length, column, /[,}]/), kind: "value", item: false, path: [...path, pair[1] ?? ""], siblings: [], complete: false };
  const token = scalarAt(line, start, column, /[:,}]/);
  const siblings = [...line.slice(open).matchAll(/[{,]\s*([A-Za-z]+)\s*:/g)].map((m) => m[1] ?? "");
  return { ...token, kind: "key", item: false, path, siblings, complete: line[token.end] === ":" };
}

/** The word around the cursor, up to a comment or a separator. */
function scalarAt(line: string, from: number, column: number, separator = /\s#/): { start: number; end: number; typed: string } {
  const rest = line.slice(from);
  const lead = Math.min(rest.length - rest.trimStart().length, Math.max(0, column - from));
  const start = from + lead;
  const quote = line[start];
  let end: number;
  if (quote === "\"" || quote === "'") {
    const close = line.indexOf(quote, start + 1);
    end = close < 0 ? line.trimEnd().length : close + 1;
  } else {
    const stop = separator.exec(line.slice(start));
    end = start + (stop ? line.slice(start, start + stop.index) : line.slice(start)).trimEnd().length;
  }
  return { start, end: Math.max(end, column), typed: line.slice(start, column).replace(/^["']/, "") };
}

function parentsOf(lines: string[], line: number, indent: number): string[] {
  const parents: string[] = [];
  for (let i = line - 1, limit = indent; i >= 0 && limit > 0; i--) {
    const text = lines[i] ?? "";
    const key = KEY.exec(text);
    if (!isContent(text) || !key || indentOf(text) >= limit) continue;
    parents.unshift(unquote(key[2] ?? ""));
    limit = indentOf(text);
  }
  return parents;
}

function siblingsOf(lines: string[], line: number, indent: number): string[] {
  const names: string[] = [];
  for (const step of [-1, 1]) {
    for (let i = line + step; i >= 0 && i < lines.length; i += step) {
      const text = lines[i] ?? "";
      if (!isContent(text)) continue;
      if (indentOf(text) < indent) break;
      const key = KEY.exec(text);
      if (key && indentOf(text) === indent) names.push(unquote(key[2] ?? ""));
    }
  }
  return names;
}

/** Names of the entries in a group, for example of all repositories. */
export function keysOf(text: string, path: string[]): string[] {
  const lines = linesOf(text);
  return lines.flatMap((line, i) => {
    const key = KEY.exec(line);
    return key && indentOf(line) > 0 && parentsOf(lines, i, indentOf(line)).join("\n") === path.join("\n") ? [unquote(key[2] ?? "")] : [];
  });
}

/** The names of modules from a path or another repository are internal and never sent to the Gallery. */
function isInternal(text: string, line: number, module: string[]): boolean {
  const inBraces = /\{(.*)/.exec(linesOf(text)[line] ?? "")?.[1] ?? "";
  if (/(^|,)\s*path\s*:/.test(inBraces) || /(^|,)\s*repository\s*:(?!\s*["']?PSGallery\b)/i.test(inBraces)) return true;
  const own = keysOf(text, module);
  return own.includes("path") || own.includes("repository");
}

/** Only then its name may be sent there. Unclear cases count as internal. */
function isFromGallery(name: string, text: string, base: string | undefined): boolean {
  const same = (n: string) => n.toLowerCase() === name.toLowerCase();
  const named = [text, base ?? ""].find((t) => keysOf(t, ["powershell", "dependencies"]).some(same));
  try {
    return named !== undefined && ownVersions(named).some((o) => o.kind === "module" && same(o.name));
  } catch {
    return false;
  }
}

interface Schema {
  $ref?: string;
  type?: string | string[];
  description?: string;
  const?: string | number | boolean;
  enum?: (string | number | boolean)[];
  default?: string | number | boolean;
  properties?: Record<string, Schema>;
  additionalProperties?: Schema | boolean;
  items?: Schema;
  then?: Schema;
  else?: Schema;
  "x-expected"?: string;
  "x-planned"?: boolean;
}

const definitions = schema.definitions as Record<string, Schema>;
const resolve = (s: Schema): Schema => (s.$ref === undefined ? s : { ...definitions[s.$ref.replace("#/definitions/", "")], ...s });

function schemaAt(path: string[], isProfile: boolean): { found: Schema; planned: boolean } | undefined {
  let found = (isProfile ? profileSchema(schema) : schema) as Schema;
  let planned = false;
  for (const name of path) {
    const group = found.properties || typeof found.additionalProperties === "object" ? found : found.else ?? found;
    const next = group.properties?.[name] ?? (typeof group.additionalProperties === "object" ? group.additionalProperties : undefined);
    if (!next) return undefined;
    found = resolve(next);
    planned ||= found["x-planned"] === true;
  }
  return { found, planned };
}

/** Explanation of an entry, for example ["tools", "powershell"]. */
export function describe(path: string[], isProfile: boolean): string | undefined {
  const at = path.length === 0 ? undefined : schemaAt(path, isProfile);
  if (!at) return undefined;
  const expected = at.found["x-expected"] ?? at.found.items?.["x-expected"];
  return [
    at.found.description,
    expected && `Expected: ${expected}.`,
    at.found.default !== undefined && `Default: \`${String(at.found.default)}\`.`,
    at.planned && "**Not available in this version of WinSpace yet.**",
  ].filter(Boolean).join("\n\n") || undefined;
}

export interface Suggestion {
  label: string;
  /** Text to insert; "$0" marks where the cursor goes. */
  insert: string;
  detail?: string;
  documentation?: string;
  /** From the schema. Other YAML extensions offer the same. */
  basic: boolean;
}

/** Answers that need the network or the project. */
export interface Sources {
  powershellVersions: () => Promise<string[]>;
  /** With long-term support, newest first. */
  nodeVersions: () => Promise<string[]>;
  /** Newest version of the newest lines. */
  pythonVersions: () => Promise<string[]>;
  gitVersions: () => Promise<string[]>;
  moduleVersions: (name: string) => Promise<string[]>;
  searchModules: (text: string) => Promise<{ name: string; version: string; description: string }[]>;
  /** Manifests of the project. */
  manifests: () => Promise<string[]>;
  /** Modules of Windows and PowerShell. */
  systemModules: () => Promise<string[]>;
}

export interface AssistInput {
  text: string;
  line: number;
  column: number;
  /** Text of winspace.yaml if the file is a profile. */
  base?: string;
}

export async function suggest({ text, line, column, base }: AssistInput, sources: Sources): Promise<{ place: Place; suggestions: Suggestion[]; incomplete: boolean } | undefined> {
  const place = placeAt(text, line, column);
  if (!place) return undefined;
  const isProfile = base !== undefined;
  const { path } = place;
  const isModules = path.join(".") === "powershell.dependencies";
  if (place.kind === "key" && path.join(".") === "powershell.testMatrix.dependencies") {
    const names = new Set([base ?? "", text].flatMap((t) => keysOf(t, ["powershell", "dependencies"])));
    return { place, incomplete: false, suggestions: [...names].filter((n) => !place.siblings.includes(n)).map((n) => ({ label: n, insert: place.complete ? n : `${n}: ["$0"]`, basic: false })) };
  }
  if (place.kind === "key") {
    const suggestions = isModules ? await moduleNames(place, base, sources) : groupKeys(place, isProfile);
    return { place, suggestions, incomplete: isModules };
  }
  return { place, suggestions: await values(place, text, line, base, sources), incomplete: false };
}

function groupKeys(place: Place, isProfile: boolean): Suggestion[] {
  const at = schemaAt(place.path, isProfile);
  const group = at?.found.properties ?? at?.found.else?.properties ?? {};
  const inBraces = place.path.length === 3;
  return Object.keys(group).filter((name) => !place.siblings.includes(name)).map((name) => {
    const path = [...place.path, name];
    const child = schemaAt(path, isProfile);
    const planned = child?.planned === true;
    const s = child?.found ?? {};
    const isGroup = s.type === "object";
    const isVersion = /version/.test(s["x-expected"] ?? "");
    const value = isGroup ? "\n  $0" : s.type === "array" ? " [$0]" : isVersion ? " \"$0\"" : s.const !== undefined ? ` ${String(s.const)}` : " $0";
    return {
      label: name, insert: place.complete ? name : `${name}:${inBraces && isGroup ? " $0" : value}`, basic: true,
      detail: planned ? "not available yet" : "",
      documentation: describe(path, isProfile) ?? "",
    };
  }).sort((a, b) => Number(a.detail !== "") - Number(b.detail !== ""));
}

/** Modules of the Gallery; in a profile first those of winspace.yaml, to change or remove them. */
async function moduleNames(place: Place, base: string | undefined, sources: Sources): Promise<Suggestion[]> {
  const taken = new Set(place.siblings.map((s) => s.toLowerCase()));
  const own = base === undefined ? [] : keysOf(base, ["powershell", "dependencies"]).filter((n) => !taken.has(n.toLowerCase()));
  const found = place.typed.trim().length < 2 ? [] : await sources.searchModules(place.typed.trim());
  return [
    ...own.flatMap((name): Suggestion[] => [
      { label: name, insert: place.complete ? name : `${name}: "$0"`, detail: "other version than in winspace.yaml", basic: false },
      ...(place.complete ? [] : [{ label: `${name} (remove)`, insert: `${name}:`, detail: "not in this profile", basic: false }]),
    ]),
    ...found.filter((m) => !taken.has(m.name.toLowerCase()) && !own.some((n) => n.toLowerCase() === m.name.toLowerCase())).map((m) => ({
      label: m.name, insert: place.complete ? m.name : `${m.name}: "${m.version}"`, detail: m.version, documentation: m.description, basic: false,
    })),
  ];
}

async function values(place: Place, text: string, line: number, base: string | undefined, sources: Sources): Promise<Suggestion[]> {
  const { path, item } = place;
  const list = (entries: string[], detail: (i: number) => string = () => "", quoted = false) => entries.map((label, i): Suggestion => ({ label, insert: quoted ? `"${label}"` : label, detail: detail(i), basic: false }));
  const key = path.join(".");
  if (key === "tools.powershell") {
    const versions = list(["5.1", ...(await sources.powershellVersions())], (i) => (i === 0 ? "Windows PowerShell, part of Windows" : "newest version with long-term support"), true);
    return item ? versions : versions.map((v) => ({ ...v, insert: `[${v.insert}]` }));
  }
  if (key === "tools.node") return list(await sources.nodeVersions(), () => "long-term support", true);
  if (key === "tools.python") return list(await sources.pythonVersions(), (i) => (i === 0 ? "newest" : ""), true);
  if (key === "tools.git") return list(await sources.gitVersions(), () => "newest", true);
  if (path[0] === "powershell" && path[1] === "dependencies" && path[2] !== undefined && !item) {
    if (path.length === 3 || path[3] === "version") return isInternal(text, line, path.slice(0, 3)) ? [] : list(await sources.moduleVersions(path[2]), (i) => (i === 0 ? "newest" : ""), true);
    if (path[3] === "repository") return list(["PSGallery", ...new Set([...keysOf(base ?? "", ["powershell", "repositories"]), ...keysOf(text, ["powershell", "repositories"])])]);
    return [];
  }
  if (path[1] === "testMatrix" && key.startsWith("powershell.")) {
    const versions = path.length === 3 && path[2] === "powershell" ? ["5.1", ...(await sources.powershellVersions())]
      : path.length === 4 && isFromGallery(path[3] ?? "", text, base) ? await sources.moduleVersions(path[3] ?? "") : [];
    return list(versions, undefined, true).map((v) => (item ? v : { ...v, insert: `[${v.insert}]` }));
  }
  if (key === "powershell.module") return list(await sources.manifests());
  if (key === "powershell.systemModules" && item) return list(await sources.systemModules());
  const s = schemaAt(path, base !== undefined)?.found;
  if (!s || item) return [];
  const fixed = s.const !== undefined ? [s.const] : s.type === "boolean" ? [true, false] : s.enum ?? s.then?.enum ?? [];
  return fixed.map((v) => ({ label: String(v), insert: String(v), detail: v === s.default ? "default" : "", basic: true }));
}

/** Explanation of what is under the mouse, as Markdown. */
export async function explain({ text, line, column, base }: AssistInput, sources: Pick<Sources, "moduleVersions" | "powershellVersions" | "nodeVersions" | "pythonVersions">): Promise<{ place: Place; text: string; basic: boolean } | undefined> {
  const place = placeAt(text, line, column);
  const current = linesOf(text)[line] ?? "";
  if (!place || column > place.end || column < place.start || current.slice(place.start, place.end).trim() === "") return undefined;
  const word = unquote(current.slice(place.start, place.end));
  const path = place.kind === "key" ? [...place.path, word] : place.path;
  if (path.length === 3 && path[0] === "powershell" && path[1] === "dependencies" && path[2] !== undefined) {
    const name = path[2];
    if (isInternal(text, line, path)) return undefined;
    const [newest] = await sources.moduleVersions(name);
    const link = `[${name} in the PowerShell Gallery](https://www.powershellgallery.com/packages/${encodeURIComponent(name)})`;
    return { place, basic: false, text: `${newest === undefined ? "No version that WinSpace supports was found in the PowerShell Gallery." : `Newest version: **${newest}**`}\n\n${link}` };
  }
  const described = describe(path, base !== undefined);
  if (described === undefined) return undefined;
  const key = path.join(".");
  const lts = key === "tools.powershell" ? (await sources.powershellVersions())[0] : key === "tools.node" ? (await sources.nodeVersions())[0] : undefined;
  if (key === "tools.python") {
    const versions = await sources.pythonVersions();
    if (versions.length > 0) return { place, basic: false, text: `${described}\n\nNewest versions: ${versions.map((v) => `**${v}**`).join(", ")}` };
  }
  return { place, basic: lts === undefined, text: lts === undefined ? described : `${described}\n\nNewest version with long-term support: **${lts}**` };
}

import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, isSeq, parseDocument, type Document, type Node, type Pair, type YAMLMap } from "yaml";
import { GALLERY } from "./config.ts";
import { WinSpaceError } from "./errors.ts";
import type { ModuleValue } from "./formTypes.ts";

/**
 * Changes single entries of winspace.yaml or of a profile. Only the affected lines change,
 * so comments and the layout stay. Every change is compared with the same change to the
 * parsed file; if they differ, the file is written anew from the parsed one.
 */

const DEPENDENCIES = ["powershell", "dependencies"];

/** An object is a module with its source. */
export type EntryValue = string | boolean | string[] | ModuleValue | null;

/** Adds an entry or replaces its value, for example ["env", "MODE"]. Null marks it as removed, for profiles. */
export function setEntry(text: string, path: [string, ...string[]], value: EntryValue): string {
  const doc = parse(text);
  const name = path.at(-1) ?? "";
  const parents = path.slice(0, -1);
  const groupOf = (length: number) => (length === 0 ? topOf(doc) : groupAt(doc, path.slice(0, length)));
  const pair = findPair(groupOf(parents.length), name);
  const written = write(value);
  return change(doc, (d) => setIn(d, [...parents, pair ? keyOf(pair) : name], value), () => {
    if (pair) return replaceValue(text, pair, written);
    let depth = parents.length;
    while (depth > 0 && !groupOf(depth)) depth--;
    const missing = path.slice(depth);
    const lines = missing.map((key, i) => `${"  ".repeat(i)}${key}:${i === missing.length - 1 && written !== "" ? ` ${written}` : ""}`);
    const group = groupOf(depth);
    if (depth > 0 && group) return addLine(text, group, lines);
    return [text.trimEnd(), "", ...lines, ""].join(eolOf(text));
  });
}

/** Takes an entry out of the file. Groups that become empty are removed too, because they are not valid. */
export function removeEntry(text: string, path: [string, ...string[]]): string {
  const doc = parse(text);
  const groupOf = (length: number) => (length === 0 ? topOf(doc) : groupAt(doc, path.slice(0, length)));
  let depth = path.length - 1;
  let pair = findPair(groupOf(depth), path[depth] ?? "");
  if (!pair) return text;
  while (depth > 0 && groupOf(depth)?.items.length === 1) {
    const parent = findPair(groupOf(depth - 1), path[depth - 1] ?? "");
    if (!parent) break;
    [pair, depth] = [parent, depth - 1];
  }
  const last = pair;
  return change(doc, (d) => d.deleteIn([...path.slice(0, depth), keyOf(last)]), () => {
    const start = lineStart(text, startOf(last.key as Node));
    return text.slice(0, start) + text.slice(lineEnd(text, endOf(text, last)) + 1);
  });
}

/** Adds a module or changes its version; its source stays. Null marks it as removed, for profiles. */
export function setDependency(text: string, name: string, version: string | null): string {
  const doc = parse(text);
  const pair = findPair(groupAt(doc, DEPENDENCIES), name);
  const value = pair?.value;
  if (version !== null && pair && isMap(value)) {
    return change(doc, (d) => d.setIn([...DEPENDENCIES, keyOf(pair), "version"], version), () => replaceNode(text, value.get("version", true), quote(version)));
  }
  return setEntry(text, ["powershell", "dependencies", name], version);
}

/** Adds a module with its source. If the file names it with the same source already, only the version changes. */
export function setModule(text: string, name: string, module: ModuleValue): string {
  const value = findPair(groupAt(parse(text), DEPENDENCIES), name)?.value;
  return isMap(value) && value.get("path") === module.path && value.get("repository") === module.repository ? setDependency(text, name, module.version) : setEntry(text, ["powershell", "dependencies", name], module);
}

export const removeDependency = (text: string, name: string): string => removeEntry(text, ["powershell", "dependencies", name]);

/** Replaces one version under "tools.powershell". */
export function setPowerShell(text: string, old: string, version: string): string {
  const doc = parse(text);
  const list = doc.getIn(["tools", "powershell"]);
  const index = isSeq(list) ? list.items.findIndex((i) => isScalar(i) && i.value === old) : -1;
  if (!isSeq(list) || index < 0) throw new WinSpaceError("CONFIG_INVALID", `PowerShell ${old} is not listed in this file.`);
  return change(doc, (d) => d.setIn(["tools", "powershell", index], version), () => replaceNode(text, list.items[index], quote(version)));
}

export interface OwnVersion {
  kind: "module" | "powershell";
  name: string;
  version: string;
}

/** Versions that this file itself names and that WinSpace can look up: PowerShell 7 and modules of the Gallery. */
export function ownVersions(text: string): OwnVersion[] {
  const raw = parse(text).toJS() as { tools?: { powershell?: unknown }; powershell?: { dependencies?: unknown } } | null;
  const list = raw?.tools?.powershell;
  const result: OwnVersion[] = (Array.isArray(list) ? list : []).filter((v): v is string => typeof v === "string" && v.startsWith("7.")).map((version) => ({ kind: "powershell", name: "PowerShell", version }));
  for (const [name, d] of Object.entries(raw?.powershell?.dependencies ?? {}) as [string, unknown][]) {
    if (typeof d === "string") result.push({ kind: "module", name, version: d });
    else if (typeof d === "object" && d !== null) {
      const { version, path, repository = GALLERY } = d as { version?: unknown; path?: unknown; repository?: unknown };
      if (typeof version === "string" && path === undefined && typeof repository === "string" && repository.toLowerCase() === GALLERY.toLowerCase()) result.push({ kind: "module", name, version });
    }
  }
  return result;
}

function parse(text: string): Document.Parsed {
  const doc = parseDocument(text);
  if (doc.errors.length > 0 || (doc.contents !== null && !isMap(doc.contents))) throw new WinSpaceError("CONFIG_INVALID", "The file has errors. Correct them first.");
  return doc;
}

function change(before: Document.Parsed, apply: (doc: Document) => void, edit: () => string | undefined): string {
  const wanted = before.clone() as Document;
  apply(wanted);
  const edited = edit();
  if (edited !== undefined) {
    const after = parseDocument(edited);
    if (after.errors.length === 0 && isDeepStrictEqual(after.toJS(), wanted.toJS())) return edited;
  }
  return wanted.toString({ lineWidth: 0, flowCollectionPadding: false });
}

/** Like doc.setIn, but also replaces a group that has no value yet. */
function setIn(doc: Document, path: string[], value: unknown): void {
  for (let i = 1; i < path.length; i++) if (!isMap(doc.getIn(path.slice(0, i)))) doc.setIn(path.slice(0, i), doc.createNode({}));
  doc.setIn(path, doc.createNode(value));
}

const topOf = (doc: Document): YAMLMap | undefined => (isMap(doc.contents) ? doc.contents : undefined);

function groupAt(doc: Document, path: string[]): YAMLMap | undefined {
  const node = doc.getIn(path);
  return isMap(node) ? node : undefined;
}

const keyOf = (pair: Pair): string => String(isScalar(pair.key) ? pair.key.value : pair.key);
const findPair = (map: YAMLMap | undefined, name: string): Pair | undefined => map?.items.find((p) => keyOf(p).toLowerCase() === name.toLowerCase());
const eolOf = (text: string) => (text.includes("\r\n") ? "\r\n" : "\n");
const quote = (version: string) => JSON.stringify(version);

function write(value: EntryValue): string {
  if (value === null) return "";
  if (typeof value === "boolean") return String(value);
  if (typeof value === "object" && !Array.isArray(value)) return `{ ${Object.entries(value).map(([k, v]) => `${k}: ${k === "version" ? quote(v as string) : write(v as string)}`).join(", ")} }`;
  if (typeof value !== "string") return `[${value.map(quote).join(", ")}]`;
  // Without quotation marks only what no version of YAML understands as something else
  return /^[A-Za-z_][A-Za-z0-9_./-]*$/.test(value) && !/^(true|false|yes|no|on|off|null|y|n)$/i.test(value) ? value : quote(value);
}

const startOf = (node: Node) => node.range?.[0] ?? 0;
const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (text: string, at: number) => {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end;
};

/** End of the last text that belongs to an entry, without empty lines after it. */
function endOf(text: string, pair: Pair): number {
  const start = startOf(pair.key as Node);
  const end = Math.max((pair.key as Node).range?.[1] ?? 0, (pair.value as Node | null)?.range?.[1] ?? 0);
  return start + text.slice(start, end).trimEnd().length;
}

function replaceNode(text: string, node: unknown, value: string): string | undefined {
  const range = (node as Node | undefined)?.range;
  return range ? text.slice(0, range[0]) + value + text.slice(range[1]) : undefined;
}

function replaceValue(text: string, pair: Pair, value: string): string | undefined {
  const keyEnd = (pair.key as Node).range?.[1];
  if (keyEnd === undefined) return undefined;
  const colon = text.indexOf(":", keyEnd);
  const end = Math.max(colon + 1, endOf(text, pair));
  return text.slice(0, colon + 1) + (value === "" ? "" : ` ${value}`) + text.slice(end);
}

/** Adds lines after the last entry of a group, as far to the right as its first one. */
function addLine(text: string, map: YAMLMap, lines: string[]): string | undefined {
  const [first, last] = [map.items[0], map.items.at(-1)];
  if (!first || !last || map.flow) return undefined;
  const start = startOf(first.key as Node);
  const indent = text.slice(lineStart(text, start), start);
  const at = lineEnd(text, endOf(text, last));
  const eol = eolOf(text);
  const before = text[at - 1] === "\r" ? at - 1 : at;
  return text.slice(0, before) + lines.map((l) => eol + indent + l).join("") + text.slice(before);
}

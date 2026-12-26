import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, isSeq, parseDocument, type Document, type Node, type Pair, type YAMLMap } from "yaml";
import { GALLERY } from "./config.ts";
import { WinSpaceError } from "./errors.ts";

/**
 * Changes single entries of winspace.yaml or of a profile. Only the affected lines change,
 * so comments and the layout stay. Every change is compared with the same change to the
 * parsed file; if they differ, the file is written anew from the parsed one.
 */

const DEPENDENCIES = ["powershell", "dependencies"];

/** Adds a module or changes its version. Null marks it as removed, for profiles. */
export function setDependency(text: string, name: string, version: string | null): string {
  const doc = parse(text);
  const pair = findPair(groupAt(doc, DEPENDENCIES), name);
  const key = pair ? keyOf(pair) : name;
  const value = pair?.value;
  if (version !== null && isMap(value)) {
    return change(doc, (d) => d.setIn([...DEPENDENCIES, key, "version"], version), () => replaceNode(text, value.get("version", true), quote(version)));
  }
  return change(doc, (d) => setIn(d, [...DEPENDENCIES, key], version), () => {
    if (pair) return replaceValue(text, pair, version === null ? "" : quote(version));
    const line = version === null ? `${name}:` : `${name}: ${quote(version)}`;
    const dependencies = groupAt(doc, DEPENDENCIES);
    if (dependencies) return addLine(text, dependencies, [line]);
    const powershell = groupAt(doc, ["powershell"]);
    if (powershell) return addLine(text, powershell, ["dependencies:", `  ${line}`]);
    return [text.trimEnd(), "", "powershell:", "  dependencies:", `    ${line}`, ""].join(eolOf(text));
  });
}

/** Takes a module out of the file. Groups that become empty are removed too, because they are not valid. */
export function removeDependency(text: string, name: string): string {
  const doc = parse(text);
  const pair = findPair(groupAt(doc, DEPENDENCIES), name);
  if (!pair) return text;
  let path = [...DEPENDENCIES, keyOf(pair)];
  let last = pair;
  while (path.length > 1 && groupAt(doc, path.slice(0, -1))?.items.length === 1) {
    path = path.slice(0, -1);
    const parent = findPair(path.length === 1 ? topOf(doc) : groupAt(doc, path.slice(0, -1)), path.at(-1) ?? "");
    if (!parent) break;
    last = parent;
  }
  return change(doc, (d) => d.deleteIn(path), () => {
    const start = lineStart(text, startOf(last.key as Node));
    return text.slice(0, start) + text.slice(lineEnd(text, endOf(text, last)) + 1);
  });
}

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
  doc.setIn(path, value);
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
  const end = Math.max(colon + 1, (pair.value as Node | null)?.range?.[1] ?? 0);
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

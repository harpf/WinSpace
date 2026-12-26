import { parseRange, type VersionRange } from "./versions.ts";

export interface PackageInfo {
  id: string;
  version: string;
  dependencies: { name: string; range: VersionRange }[];
}

/**
 * Reads the description of a NuGet package. Only a few simple elements are needed, so
 * this is not a general XML parser. Returns undefined if something is missing.
 */
export function parseNuspec(xml: string): PackageInfo | undefined {
  const text = xml.replace(/<!--[\s\S]*?-->/g, "");
  const element = (name: string) => {
    const value = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([^<]*)<`).exec(text)?.[1];
    return value === undefined ? undefined : decode(value).trim();
  };
  const [id, version] = [element("id"), element("version")];
  if (!id || !version) return undefined;
  const dependencies: PackageInfo["dependencies"] = [];
  for (const [, attributes = ""] of text.matchAll(/<(?:\w+:)?dependency\s([^>]*)>/g)) {
    const attribute = (name: string) => {
      const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
      return match ? decode(match[1] ?? match[2] ?? "") : undefined;
    };
    const name = attribute("id");
    const range = parseRange(attribute("version") ?? "");
    if (!name || !range) return undefined;
    dependencies.push({ name, range });
  }
  return { id, version, dependencies };
}

export function decode(text: string): string {
  const names: Record<string, string> = { lt: "<", gt: ">", quot: "\"", apos: "'", amp: "&" };
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, key: string) => {
    if (!key.startsWith("#")) return names[key] ?? all;
    return String.fromCodePoint(key[1]?.toLowerCase() === "x" ? parseInt(key.slice(2), 16) : Number(key.slice(1)));
  });
}

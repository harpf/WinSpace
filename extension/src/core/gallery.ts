import { PESTER_MAJOR } from "./config.ts";
import { WinSpaceError } from "./errors.ts";
import type { Authorize, HttpClient } from "./http.ts";
import { GALLERY_ADDRESS } from "./sources.ts";
import { decode } from "./nuspec.ts";
import { compareVersions } from "./versions.ts";

export interface GalleryModule {
  name: string;
  version: string;
  description: string;
  authors: string;
  downloads: number;
}

/** Versions that winspace.yaml accepts, without previews. */
export const STABLE = /^\d+(\.\d+){1,3}$/;
const quoted = (text: string) => encodeURIComponent(`'${text.replaceAll("'", "''")}'`);

/** Searches the PowerShell Gallery. Scripts are left out. */
export async function searchModules(http: HttpClient, text: string, signal?: AbortSignal): Promise<GalleryModule[]> {
  const xml = await http.getText(`${GALLERY_ADDRESS}/Search()?$filter=IsLatestVersion&searchTerm=${quoted(text)}&targetFramework=''&includePrerelease=false&$skip=0&$top=40`, signal);
  return entries(xml).filter((e) => /\bPSModule\b/i.test(e("Tags"))).map((e) => ({
    name: e("Id"), version: e("Version"), description: e("Description").replace(/\s+/g, " ").trim(), authors: e("Authors"), downloads: Number(e("DownloadCount")) || 0,
  })).filter((m) => m.name !== "" && STABLE.test(m.version));
}

/** Finished versions that WinSpace supports, newest first. */
export async function moduleVersions(http: HttpClient, name: string, signal?: AbortSignal): Promise<string[]> {
  const versions = (await feedPackages(http, GALLERY_ADDRESS, name, signal)).map((p) => p.version).filter((v) => isStable(name, v));
  return [...new Set(versions)].sort(compareVersions).reverse();
}

export function isStable(name: string, version: string): boolean {
  return STABLE.test(version) && (name.toLowerCase() !== "pester" || version.split(".")[0] === PESTER_MAJOR);
}

/** All versions of a package in a repository of NuGet version 2, without withdrawn ones. */
export async function feedPackages(http: HttpClient, repository: string, name: string, signal?: AbortSignal, authorize?: Authorize): Promise<{ version: string; url: string }[]> {
  const found: { version: string; url: string }[] = [];
  let address: string | undefined = `${repository}/FindPackagesById()?id=${quoted(name)}`;
  // Each page has 100 entries
  for (let page = 0; address !== undefined && page < 30; page++) {
    const xml: string = await http.getText(address, signal, authorize);
    if (!/<(feed|entry|link)[\s>]/.test(xml) || /<html[\s>]/i.test(xml)) throw new WinSpaceError("DOWNLOAD_FAILED", `${repository} does not answer like a NuGet repository of version 2.`);
    for (const [, entry = ""] of xml.matchAll(ENTRY)) {
      const e = property(entry);
      const source = /<content\s[^>]*src="([^"]*)"/.exec(entry)?.[1];
      // Versions withdrawn by their author have the year 1900
      if (e("Published").startsWith("1900") || e("Version") === "") continue;
      found.push({ version: e("Version"), url: source === undefined ? "" : new URL(decode(source), `${repository}/`).href });
    }
    const next = /<link\s[^>]*rel="next"[^>]*>/.exec(xml)?.[0];
    const href = next === undefined ? undefined : /href="([^"]*)"/.exec(next)?.[1];
    address = href === undefined ? undefined : samePlace(http.publicAddress(new URL(decode(href), `${repository}/`).href), repository);
  }
  return found;
}

/** The next page must come from the same repository. */
function samePlace(address: string, repository: string): string {
  const [next, own] = [new URL(address), new URL(repository)];
  if (next.host === own.host) return own.protocol === "https:" ? address.replace(/^http:/, "https:") : address;
  throw new WinSpaceError("DOWNLOAD_FAILED", `${repository} continues at an unexpected address: ${address}`);
}

const ENTRY = /<entry>([\s\S]*?)<\/entry>/g;

/** Reads properties of the entries of a feed. Names without a value are "". */
const entries = (xml: string) => [...xml.matchAll(ENTRY)].map(([, entry = ""]) => property(entry));

function property(entry: string): (name: string) => string {
  return (name) => {
    const value = new RegExp(`<d:${name}(?:\\s[^>]*)?>([^<]*)<`).exec(entry)?.[1];
    // Older answers name the package only in the title
    return decode(value ?? (name === "Id" ? /<title[^>]*>([^<]*)</.exec(entry)?.[1] ?? "" : ""));
  };
}

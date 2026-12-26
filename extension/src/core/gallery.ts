import { PESTER_MAJOR } from "./config.ts";
import { WinSpaceError } from "./errors.ts";
import type { HttpClient } from "./http.ts";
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
  const versions = new Set<string>();
  let address: string | undefined = `${GALLERY_ADDRESS}/FindPackagesById()?id=${quoted(name)}`;
  // Each page has 100 entries
  for (let page = 0; address !== undefined && page < 30; page++) {
    const xml: string = await http.getText(address, signal);
    for (const e of entries(xml)) {
      // Versions withdrawn by their author have the year 1900
      if (e("Published").startsWith("1900") || !STABLE.test(e("Version"))) continue;
      if (name.toLowerCase() !== "pester" || e("Version").split(".")[0] === PESTER_MAJOR) versions.add(e("Version"));
    }
    const next = /<link\s[^>]*rel="next"[^>]*>/.exec(xml)?.[0];
    const href = next === undefined ? undefined : /href="([^"]*)"/.exec(next)?.[1];
    address = href === undefined ? undefined : samePlace(http.publicAddress(decode(href)));
  }
  return [...versions].sort(compareVersions).reverse();
}

/** The next page must come from the Gallery too. */
function samePlace(address: string): string {
  if (URL.canParse(address) && new URL(address).host === new URL(GALLERY_ADDRESS).host) return address.replace(/^http:/, "https:");
  throw new WinSpaceError("DOWNLOAD_FAILED", `The PowerShell Gallery continues at an unexpected address: ${address}`);
}

/** Reads properties of the entries of a feed. Names without a value are "". */
function entries(xml: string): ((name: string) => string)[] {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, entry = ""]) => (name: string) => {
    const value = new RegExp(`<d:${name}(?:\\s[^>]*)?>([^<]*)<`).exec(entry)?.[1];
    // Older answers name the package only in the title
    return decode(value ?? (name === "Id" ? /<title[^>]*>([^<]*)</.exec(entry)?.[1] ?? "" : ""));
  });
}

import * as path from "node:path";
import { WinSpaceError } from "./errors.ts";
import type { HttpClient } from "./http.ts";
import { PYTHON_ADDRESS } from "./sources.ts";
import type { ToolSetup } from "./space.ts";
import { isSha256, type Artifact } from "./store.ts";
import { compareVersions } from "./versions.ts";

/** Older ones have no checksum in the list of python.org. */
export const OLDEST_PYTHON = "3.11.0";
/** Older versions are on further pages. The limit only stops a list that leads in a circle. */
const MAX_PAGES = 20;

/** Entry of the list that the install manager of Python uses. */
interface Entry {
  id: string;
  "sort-version": string;
  url: string;
  hash?: { sha256?: string };
}

const lineOf = (version: string) => version.split(".").slice(0, 2).join(".");
/** The complete Python for x64, without variants such as "free-threaded" and without previews. */
const isUsable = (e: Entry) => /^\d+\.\d+\.\d+$/.test(e["sort-version"]) && e.id === `pythoncore-${lineOf(e["sort-version"])}-64` && compareVersions(e["sort-version"], OLDEST_PYTHON) >= 0;

async function* pages(http: HttpClient, signal?: AbortSignal): AsyncGenerator<Entry[]> {
  let address: string | undefined = `${PYTHON_ADDRESS}/index-windows.json`;
  for (let i = 0; address !== undefined && i < MAX_PAGES; i++) {
    const page = JSON.parse(await http.getText(address, signal)) as { versions: Entry[]; next?: string | null };
    yield page.versions.filter(isUsable);
    address = page.next ? new URL(page.next, address).href : undefined;
  }
}

/** Finds Python and its published checksum. */
export async function resolvePython(version: string, http: HttpClient, signal?: AbortSignal): Promise<Artifact> {
  const sameLine: string[] = [];
  for await (const entries of pages(http, signal)) {
    const entry = entries.find((e) => e["sort-version"] === version);
    if (!entry) {
      sameLine.push(...entries.map((e) => e["sort-version"]).filter((v) => lineOf(v) === lineOf(version)));
      continue;
    }
    const sha256 = entry.hash?.sha256?.toLowerCase() ?? "";
    // Otherwise a mirror or a rule of the company for python.org would not apply
    if (!entry.url.startsWith(`${PYTHON_ADDRESS}/`)) throw new WinSpaceError("DOWNLOAD_FAILED", `The list of python.org names another address for Python ${version}: ${entry.url}`);
    if (!isSha256(sha256)) throw new WinSpaceError("CHECKSUM_MISMATCH", `python.org names no usable checksum for Python ${version}.`);
    return { url: entry.url, sha256 };
  }
  const newest = sameLine.sort(compareVersions).at(-1);
  // Lines that only get security fixes are published without files for Windows
  throw new WinSpaceError("VERSION_NOT_FOUND", `Python ${version} is not available for Windows on python.org.${newest === undefined ? "" : ` The newest one of this line is ${newest}.`}`);
}

/** Puts Python into a space. Packages belong into a virtual environment of the project. */
export function pythonSetup(archive: string): ToolSetup {
  return {
    id: "python",
    archive: { file: archive },
    environment: (folder = "") => ({
      path: [folder, path.join(folder, "Scripts")],
      variables: { PIP_REQUIRE_VIRTUALENV: "1", PIP_DISABLE_PIP_VERSION_CHECK: "1" },
    }),
  };
}

/** Newest version of the newest lines, newest line first. */
export async function supportedPythons(http: HttpClient, signal?: AbortSignal): Promise<string[]> {
  const newest = new Map<string, string>();
  for await (const entries of pages(http, signal)) {
    for (const { "sort-version": version } of entries) {
      const known = newest.get(lineOf(version));
      if (known === undefined || compareVersions(version, known) > 0) newest.set(lineOf(version), version);
    }
    if (newest.size >= 3) break;
  }
  return [...newest.values()].sort((a, b) => compareVersions(b, a)).slice(0, 3);
}

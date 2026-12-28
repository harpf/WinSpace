import * as path from "node:path";
import { WinSpaceError } from "./errors.ts";
import { NotFoundError, type HttpClient } from "./http.ts";
import { NODE_ADDRESS } from "./sources.ts";
import type { ToolSetup } from "./space.ts";
import { isSha256, type Artifact } from "./store.ts";
import { compareVersions } from "./versions.ts";

const nameOf = (version: string) => `node-v${version}-win-x64`;

/** Finds Node and its published checksum. */
export async function resolveNode(version: string, http: HttpClient, signal?: AbortSignal): Promise<Artifact> {
  const base = `${NODE_ADDRESS}/v${version}`;
  const name = `${nameOf(version)}.zip`;
  let sums: string;
  try {
    sums = await http.getText(`${base}/SHASUMS256.txt`, signal);
  } catch (e) {
    if (e instanceof NotFoundError) throw new WinSpaceError("VERSION_NOT_FOUND", `Node ${version} does not exist on nodejs.org.`, { cause: e });
    throw e;
  }
  const line = sums.split(/\r?\n/).map((l) => l.trim().split(/\s+\*?/)).find(([, file]) => file === name);
  // Very old versions had no ZIP file for Windows
  if (!line) throw new WinSpaceError("VERSION_NOT_FOUND", `Node ${version} is not available as a ZIP file for Windows x64.`);
  const sha256 = line[0]?.toLowerCase() ?? "";
  if (!isSha256(sha256)) throw new WinSpaceError("CHECKSUM_MISMATCH", `nodejs.org names no usable checksum for ${name}.`);
  return { url: `${base}/${name}`, sha256 };
}

/** Puts Node with npm into a space. Packages that are installed globally belong to the space too. */
export function nodeSetup(archive: string, version: string): ToolSetup {
  return {
    id: "node",
    archive: { file: archive, options: { root: nameOf(version) } },
    environment: (folder = "", paths) => ({
      // First the global packages, so that a newer npm among them is used
      path: [path.join(paths.home, "npm"), folder],
      variables: { npm_config_update_notifier: "false" },
    }),
  };
}

/** Newest version of each line with long-term support, newest line first. */
export async function supportedNodes(http: HttpClient, signal?: AbortSignal): Promise<string[]> {
  const all = JSON.parse(await http.getText(`${NODE_ADDRESS}/index.json`, signal)) as { version: string; lts: string | false; files: string[] }[];
  const newest = new Map<string, string>();
  for (const { version, lts, files } of all) {
    const number = /^v(\d+\.\d+\.\d+)$/.exec(version)?.[1];
    if (number === undefined || lts === false || !files.includes("win-x64-zip")) continue;
    const line = number.split(".")[0] ?? "";
    const known = newest.get(line);
    if (known === undefined || compareVersions(number, known) > 0) newest.set(line, number);
  }
  return [...newest.values()].sort((a, b) => compareVersions(b, a)).slice(0, 3);
}

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { WinSpaceError } from "./errors.ts";
import { NotFoundError, type HttpClient } from "./http.ts";
import { GIT_ADDRESS, GIT_LATEST, GIT_RELEASES } from "./sources.ts";
import type { ToolSetup } from "./space.ts";
import { isSha256, type Artifact } from "./store.ts";

/** What GitHub says about a release. */
interface Release {
  tag_name: string;
  body?: string | null;
  assets: { name: string; digest?: string | null }[];
}

/** "2.47.1" means the first release for Windows, as its publisher names it: 2.47.1.windows.1. */
function namesOf(version: string): { tag: string; file: string } {
  const [, number = version, revision = "1"] = /^(\d+\.\d+\.\d+)(?:\.windows\.(\d+))?$/.exec(version) ?? [];
  return { tag: `v${number}.windows.${revision}`, file: `MinGit-${number}${revision === "1" ? "" : `.${revision}`}-64-bit.zip` };
}

async function ask(address: string, http: HttpClient, signal?: AbortSignal): Promise<Release> {
  try {
    return JSON.parse(await http.getText(address, signal)) as Release;
  } catch (e) {
    if (e instanceof WinSpaceError && /HTTP (403|429)/.test(e.message)) {
      throw new WinSpaceError("DOWNLOAD_FAILED", `${e.message} GitHub answers only 60 questions per hour for each internet address. Try again later. Once winspace.lock names Git, WinSpace does not ask any more.`, { cause: e });
    }
    throw e;
  }
}

/** Finds the small Git for Windows without installer, and its published checksum. */
export async function resolveGit(version: string, http: HttpClient, signal?: AbortSignal): Promise<Artifact> {
  const { tag, file } = namesOf(version);
  let release: Release;
  try {
    release = await ask(`${GIT_RELEASES}/${tag}`, http, signal);
  } catch (e) {
    if (e instanceof NotFoundError) throw new WinSpaceError("VERSION_NOT_FOUND", `Git ${version} (${tag}) does not exist for Windows on GitHub.`, { cause: e });
    throw e;
  }
  const asset = release.assets.find((a) => a.name === file);
  if (!asset) throw new WinSpaceError("VERSION_NOT_FOUND", `The release ${tag} of Git contains no ${file}.`);
  // GitHub calculates it for files since 2025. The publisher writes a table into the text of the release
  const calculated = /^sha256:(.*)$/i.exec(asset.digest ?? "")?.[1]?.toLowerCase();
  const written = (release.body ?? "").split(/\r?\n/).map((l) => l.split("|").map((c) => c.trim())).find((cells) => cells.includes(file))?.map((c) => c.toLowerCase()).find(isSha256);
  if (calculated !== undefined && written !== undefined && calculated !== written) {
    throw new WinSpaceError("CHECKSUM_MISMATCH", `GitHub and the text of the release ${tag} name different checksums for ${file}. Do not use this version until the reason is known.`);
  }
  const sha256 = calculated ?? written ?? "";
  if (!isSha256(sha256)) throw new WinSpaceError("CHECKSUM_MISMATCH", `The release ${tag} of Git names no usable checksum for ${file}.`);
  return { url: `${GIT_ADDRESS}/${tag}/${file}`, sha256 };
}

const ID = "git";

/** Puts Git into a space. Its Unix programs stay out of PATH, because "find" and "sort" would replace those of Windows. */
export function gitSetup(archive: string): ToolSetup {
  return {
    id: ID,
    archive: { file: archive },
    adapt: async (folder) => {
      const file = path.join(folder, "etc", "gitconfig");
      await fs.writeFile(file, withoutIncludes(await fs.readFile(file, "utf8")));
    },
    environment: (folder = "") => ({ path: [path.join(folder, "cmd")], variables: {} }),
  };
}

/**
 * The settings that come with MinGit include those of a Git that is installed under "Program
 * Files". A space must not depend on them, see P41 in docs/problems.md.
 */
export function withoutIncludes(settings: string): string {
  let inside = false;
  return settings.split("\n").filter((line) => {
    if (/^\s*\[/.test(line)) inside = /^\s*\[include(if)?[\s\]]/i.test(line);
    return !inside;
  }).join("\n");
}

/** Where the Git of a space is. */
export const gitFolder = (tools: string): string => path.join(tools, ID, "cmd");

/** The newest version, written as in winspace.yaml. */
export async function newestGit(http: HttpClient, signal?: AbortSignal): Promise<string[]> {
  const version = /^v(\d+\.\d+\.\d+\.windows\.\d+)$/.exec((await ask(GIT_LATEST, http, signal)).tag_name)?.[1];
  return version === undefined ? [] : [version.replace(/\.windows\.1$/, "")];
}

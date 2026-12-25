import type { OwnVersion } from "./edit.ts";
import { moduleVersions } from "./gallery.ts";
import { newestVersions } from "./generator.ts";
import type { HttpClient } from "./http.ts";
import { compareVersions } from "./versions.ts";

export interface Update extends OwnVersion {
  newest: string;
  /** The first number changes, so something may work differently. */
  major: boolean;
}

/** Looks for newer versions. What cannot be asked for is returned by name in "unknown". */
export async function findUpdates(http: HttpClient, own: OwnVersion[], log: (text: string) => void): Promise<{ updates: Update[]; unknown: string[] }> {
  const unknown: string[] = [];
  const found = await Promise.all(own.map(async (o): Promise<Update | undefined> => {
    try {
      const newest = o.kind === "powershell" ? (await newestVersions(http, log)).powershell : (await moduleVersions(http, o.name))[0];
      if (newest === undefined) unknown.push(o.name);
      // For example a version of PowerShell that is newer than the LTS one
      if (newest === undefined || compareVersions(newest, o.version) <= 0) return undefined;
      return { ...o, newest, major: newest.split(".")[0] !== o.version.split(".")[0] };
    } catch (e) {
      log(`Updates of ${o.name} are unknown: ${e instanceof Error ? e.message : String(e)}`);
      unknown.push(o.name);
      return undefined;
    }
  }));
  return { updates: found.filter((u) => u !== undefined), unknown };
}

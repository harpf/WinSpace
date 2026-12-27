import * as fs from "node:fs/promises";
import * as path from "node:path";

const SKIPPED = new Set(["node_modules", ".git", ".venv"]);

export const isTestFile = (name: string): boolean => /\.tests\.ps1$/i.test(name);

/** All *.Tests.ps1 files below a folder. */
export const findTests = (folder: string): Promise<string[]> => findFiles(folder, isTestFile);

/** Everything whose execution can be counted: scripts and script modules, but no tests. */
export const findCode = (folder: string): Promise<string[]> => findFiles(folder, (name) => /\.psm?1$/i.test(name) && !isTestFile(name));

/** Sorted. Links are not followed. */
async function findFiles(folder: string, wanted: (name: string) => boolean): Promise<string[]> {
  const files: string[] = [];
  const search = async (inner: string): Promise<void> => {
    for (const entry of await fs.readdir(inner, { withFileTypes: true })) {
      if (entry.isDirectory() && !SKIPPED.has(entry.name.toLowerCase())) await search(path.join(inner, entry.name));
      else if (entry.isFile() && wanted(entry.name)) files.push(path.join(inner, entry.name));
    }
  };
  await search(folder);
  return files.sort((a, b) => a.localeCompare(b));
}

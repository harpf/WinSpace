import * as fs from "node:fs/promises";
import * as path from "node:path";
import { WinSpaceError } from "./errors.ts";
import { kindOf } from "./removeTree.ts";
import type { Space } from "./space.ts";

/** Not part of a module, but often large. */
const SKIPPED = new Set([".git", ".vs", ".vscode", ".venv", "node_modules"]);

/**
 * Copies the module of the project into the module folder of a test space, so that tests
 * can import it by name. Links are not followed: they could lead anywhere.
 */
export async function copyModule(space: Space, module: string, { signal, log }: { signal?: AbortSignal; log?: (text: string) => void } = {}): Promise<string> {
  const source = path.resolve(space.project, module);
  const name = path.basename(source).replace(/\.ps[dm]1$/i, "");
  const target = path.join(space.paths.modules, name);
  if ((await kindOf(source)) !== "file") throw new WinSpaceError("MODULE_INVALID", `${source} does not exist.`);
  if ((await kindOf(target)) !== "missing") throw new WinSpaceError("MODULE_CONFLICT", `${name} is the module of this project, but another module needs a package with the same name.`);
  await copyFolder(path.dirname(source), target, { ...(signal && { signal }), ...(log && { log }) });
  return target;
}

export async function copyFolder(source: string, target: string, { signal, log }: { signal?: AbortSignal; log?: (text: string) => void } = {}): Promise<void> {
  // The copy would contain itself without end
  const inside = path.relative(await fs.realpath(source), await fs.realpath(path.dirname(target)));
  if (inside === "" || (!path.isAbsolute(inside) && inside.split(path.sep)[0] !== "..")) throw new WinSpaceError("MODULE_INVALID", `${source} contains the folder of the spaces and cannot be copied into one. Choose the folder of the module itself.`);
  const copy = async (from: string, to: string): Promise<void> => {
    await fs.mkdir(to);
    for (const entry of await fs.readdir(from, { withFileTypes: true })) {
      signal?.throwIfAborted();
      const [a, b] = [path.join(from, entry.name), path.join(to, entry.name)];
      if (entry.isSymbolicLink()) log?.(`${a} is a link and was not copied`);
      else if (entry.isFile()) await fs.copyFile(a, b);
      else if (entry.isDirectory() && !SKIPPED.has(entry.name.toLowerCase())) await copy(a, b);
    }
  };
  await copy(source, target);
}

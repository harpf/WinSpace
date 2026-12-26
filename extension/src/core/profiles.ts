import { randomBytes } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isMap, parseDocument } from "yaml";
import { CONFIG_FILE, parseConfig, parseProfile, type ConfigResult } from "./config.ts";
import { deleteDraft } from "./delete.ts";
import { WinSpaceError } from "./errors.ts";
import { errorCode, whileBusy } from "./removeTree.ts";

/** winspace.yaml itself, without a profile. */
export const BASE = "";
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const PROFILE_FILE = /^winspace\.([A-Za-z0-9][A-Za-z0-9_-]{0,39})\.yaml$/i;

export const isProfileName = (name: string) => NAME.test(name);
export const profileFile = (profile: string) => (profile === BASE ? CONFIG_FILE : `winspace.${profile}.yaml`);

/** Profile of a file name: BASE for winspace.yaml, undefined for any other file. */
export function profileOf(fileName: string): string | undefined {
  return fileName.toLowerCase() === CONFIG_FILE ? BASE : PROFILE_FILE.exec(fileName)?.[1];
}

/** BASE first. Empty if there is no winspace.yaml, because profiles build on it. */
export async function listProfiles(project: string): Promise<string[]> {
  const names = await fs.readdir(project).catch(() => []);
  const profiles = names.map(profileOf).filter((p) => p !== undefined);
  return profiles.includes(BASE) ? profiles.sort((a, b) => a.localeCompare(b)) : [];
}

export async function loadConfig(project: string, profile: string): Promise<ConfigResult> {
  const read = async (file: string) => {
    try {
      return await fs.readFile(path.join(project, file), "utf8");
    } catch (e) {
      if (errorCode(e) === "ENOENT") throw new WinSpaceError("CONFIG_INVALID", `${file} does not exist in ${project}.`, { cause: e });
      throw e;
    }
  };
  const base = await read(CONFIG_FILE);
  return profile === BASE ? parseConfig(base) : parseProfile(await read(profileFile(profile)), base);
}

/** Name for winspace.yaml, from the name of the folder. */
export const projectName = (project: string) => path.basename(project).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "") || "project";

/** Never overwrites a file. */
export async function createFile(folder: string, name: string, text: string): Promise<string> {
  const file = path.join(folder, name);
  try {
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(file, text, { flag: "wx" });
  } catch (e) {
    if (errorCode(e) === "EEXIST") throw new WinSpaceError("FILE_EXISTS", `${file} already exists.`, { cause: e });
    throw e;
  }
  return file;
}

export const newProfileText = `# Only the differences to ${CONFIG_FILE}. An entry without a value, such as "PowerShellGet:", is removed.
version: 1

# tools:
#   powershell: ["5.1"]
# powershell:
#   dependencies:
#     PowerShellGet: "2.2.5"
`;

// Templates: files of the user on this computer that are copied into projects

export const templateFolder = (root: string) => path.join(root, "templates");

export async function listTemplates(root: string): Promise<string[]> {
  return templateNames(await fs.readdir(templateFolder(root)).catch(() => []));
}

export const templateNames = (files: string[]): string[] =>
  files.filter((n) => n.endsWith(".yaml") && isProfileName(n.slice(0, -5))).map((n) => n.slice(0, -5)).sort((a, b) => a.localeCompare(b));

export interface Template {
  name: string;
  text: string;
}

export const readTemplate = async (root: string, name: string): Promise<Template> => ({ name, text: await fs.readFile(path.join(templateFolder(root), `${name}.yaml`), "utf8") });

export const saveTemplate = (root: string, name: string, text: string) => createFile(templateFolder(root), `${name}.yaml`, text);

/**
 * Copies a template into a project. Without a winspace.yaml it becomes that file and gets
 * the name of the project, otherwise it becomes a profile. Comments stay.
 */
export async function useTemplate({ name, text }: Template, project: string, profile: string): Promise<string> {
  const doc = parseDocument(text);
  if (doc.errors.length > 0 || !isMap(doc.contents)) throw new WinSpaceError("CONFIG_INVALID", `The template "${name}" is not valid YAML.`);
  if (profile === BASE) {
    doc.set("name", projectName(project));
  } else for (const entry of ["name", "space"]) doc.delete(entry);
  return createFile(project, profileFile(profile), doc.toString({ lineWidth: 0 }));
}

// Projects that were opened on this computer

export interface KnownProject {
  path: string;
  name: string;
  opened: string;
}

const LIST = "projects.json";

/** A damaged list is not worth an error: it fills itself again. */
export async function listProjects(root: string): Promise<KnownProject[]> {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(root, LIST), "utf8")) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((p): p is KnownProject => ["path", "name", "opened"].every((k) => typeof (p as Record<string, unknown> | null)?.[k] === "string"));
  } catch {
    return [];
  }
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

export async function rememberProject(root: string, project: { path: string; name: string }): Promise<void> {
  const others = (await listProjects(root)).filter((p) => !samePath(p.path, project.path));
  await writeProjects(root, [{ path: project.path, name: project.name, opened: new Date().toISOString() }, ...others].slice(0, 50));
}

/** Only shortens the list. The project itself stays as it is. */
export async function forgetProject(root: string, project: string): Promise<void> {
  await writeProjects(root, (await listProjects(root)).filter((p) => !samePath(p.path, project)));
}

/** Two windows at the same moment: the last one wins, but the file is never half written. */
async function writeProjects(root: string, projects: KnownProject[]): Promise<void> {
  await fs.mkdir(root, { recursive: true });
  const draft = `${LIST}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.writeFile(path.join(root, draft), `${JSON.stringify(projects, null, 2)}\n`, { flag: "wx" });
    await whileBusy(() => fs.rename(path.join(root, draft), path.join(root, LIST)));
  } finally {
    await deleteDraft(root, draft);
  }
}

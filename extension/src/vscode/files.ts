import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { WinSpaceError } from "../core/errors.ts";
import { lockFile } from "../core/lock.ts";
import { createFile, profileFile, templateFolder } from "../core/profiles.ts";
import { kindOf } from "../core/removeTree.ts";
import type { Project } from "./projects.ts";

/** Copies, renames and deletes the files of profiles and templates. Lock files go along. */

async function mustBeFree(...files: string[]): Promise<void> {
  for (const file of files) if ((await kindOf(file)) !== "missing") throw new WinSpaceError("FILE_EXISTS", `${path.basename(file)} already exists. Nothing was changed.`);
}

const profileFiles = (project: Project, profile: string) => [profileFile(profile), lockFile(profile)].map((name) => path.join(project.folder.uri.fsPath, name)) as [string, string];
const templateFile = (root: string, template: string) => path.join(templateFolder(root), `${template}.yaml`);

/** With the editor, so that open files move along and it can be undone. */
async function rename(from: string, to: string): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  edit.renameFile(vscode.Uri.file(from), vscode.Uri.file(to), { overwrite: false });
  if (!(await vscode.workspace.applyEdit(edit))) throw new WinSpaceError("FILE_EXISTS", `${path.basename(from)} could not be renamed.`);
}

/** Only to the recycle bin. Where there is none, the file stays. */
async function recycle(file: string): Promise<void> {
  try {
    await vscode.workspace.fs.delete(vscode.Uri.file(file), { useTrash: true });
  } catch (e) {
    throw new WinSpaceError("DELETE_REFUSED", `${path.basename(file)} could not be moved to the recycle bin: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
}

export async function duplicateProfile(project: Project, from: string, to: string): Promise<string> {
  const [source, target] = [profileFiles(project, from), profileFiles(project, to)];
  await mustBeFree(...target);
  const folder = project.folder.uri.fsPath;
  if ((await kindOf(source[1])) === "file") await createFile(folder, path.basename(target[1]), await fs.readFile(source[1], "utf8"));
  return createFile(folder, path.basename(target[0]), await fs.readFile(source[0], "utf8"));
}

/** The space of the profile ends, because it belongs to the old name. */
export async function renameProfile(project: Project, from: string, to: string): Promise<void> {
  const [source, target] = [profileFiles(project, from), profileFiles(project, to)];
  await mustBeFree(...target);
  const active = project.active === from;
  await project.stop(from);
  if ((await kindOf(source[1])) === "file") await rename(source[1], target[1]);
  await rename(source[0], target[0]);
  if (active) await project.setActive(to);
}

export async function deleteProfile(project: Project, profile: string): Promise<void> {
  await project.stop(profile);
  const [config, lock] = profileFiles(project, profile);
  await recycle(config);
  if ((await kindOf(lock)) === "file") await recycle(lock);
}

export async function duplicateTemplate(root: string, from: string, to: string): Promise<string> {
  return createFile(templateFolder(root), `${to}.yaml`, await fs.readFile(templateFile(root, from), "utf8"));
}

export async function renameTemplate(root: string, from: string, to: string): Promise<void> {
  await mustBeFree(templateFile(root, to));
  await rename(templateFile(root, from), templateFile(root, to));
}

export const deleteTemplate = (root: string, template: string): Promise<void> => recycle(templateFile(root, template));

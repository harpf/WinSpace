/** What the extension and the form tell each other. No imports: the form runs in a browser. */

/** "own": in this file. "base": only in winspace.yaml. "removed": taken away by this profile. */
export type Origin = "own" | "base" | "removed";

export interface Field<T> {
  value: T;
  origin: Origin;
}

export interface FormState {
  file: string;
  isProfile: boolean;
  /** The file cannot be shown as a form until this is corrected in the text. */
  broken?: string;
  problems: { message: string; line: number }[];
  name: string;
  autostart: boolean;
  shells: Field<string[]>;
  /** Versions of PowerShell 7 to choose from. */
  sevens: string[];
  module: Field<string>;
  tests: Field<string>;
  systemModules: Field<"all" | string[]>;
  /** System modules to choose from. */
  systemNames: string[];
  manifests: string[];
  modules: { name: string; version: string; source: string; folder: boolean; origin: Origin; before?: string }[];
  /** Versions for tests. "modules" has every module that can be listed. */
  matrix: { powershell: Field<string[]>; modules: { name: string; versions: Field<string[]> }[] };
  repositories: { name: string; value: string; origin: Origin }[];
  env: { name: string; value: string; origin: Origin }[];
  /** Entries that only the text shows. */
  others: string[];
}

/** A module with its source, either "path" or "repository". */
export interface ModuleValue {
  version: string;
  path?: string;
  repository?: string;
}

export type FormPath = [string, ...string[]];

export type FormChange =
  | { op: "set"; path: FormPath; value: string | boolean | string[] | ModuleValue }
  /** Takes the entry away; in a profile also one of winspace.yaml. */
  | { op: "remove"; path: FormPath }
  /** Back to the value of winspace.yaml. */
  | { op: "reset"; path: FormPath };

export type ToExtension = FormChange | { op: "ready" } | { op: "addModule" } | { op: "addFolder" } | { op: "changeModule"; name: string } | { op: "openText" };
export type ToForm = { type: "state"; state: FormState } | { type: "rejected"; path: FormPath; message: string };

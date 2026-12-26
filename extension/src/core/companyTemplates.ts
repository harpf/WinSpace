import * as fs from "node:fs/promises";
import * as path from "node:path";
import { WinSpaceError } from "./errors.ts";
import { templateNames, type Template } from "./profiles.ts";
import type { CompanyRules } from "./rules.ts";

export interface CompanyTemplateList {
  /** Undefined: the company offers no templates. */
  folder?: string;
  names: string[];
  /** Why the folder cannot be read. */
  problem?: string;
}

/** Far more than any winspace.yaml needs. */
const MAX_SIZE = 256 * 1024;

/**
 * Templates in a folder that an administrator names, normally on a share. WinSpace only reads them.
 * A server that does not answer can block a file operation for a minute, and Node has few threads
 * for them. So there is never more than one, and nobody waits longer than the time limit.
 */
export class CompanyTemplates {
  readonly #rules: Pick<CompanyRules, "current">;
  readonly #limit: number;
  readonly #listeners = new Set<() => void>();
  #last: Promise<unknown> = Promise.resolve();
  /** As it was last read, so that views never wait. */
  current: CompanyTemplateList = { names: [] };

  constructor(rules: Pick<CompanyRules, "current">, limit = 10_000) {
    this.#rules = rules;
    this.#limit = limit;
  }

  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }

  /** Does not reject: a missing folder must not stop anything else. */
  async refresh(): Promise<CompanyTemplateList> {
    const folder = this.#rules.current.templateFolder;
    let next: CompanyTemplateList = { names: [] };
    if (folder !== undefined) {
      next = await this.#ask(folder, () => fs.readdir(folder, { withFileTypes: true })).then(
        (entries) => ({ folder, names: templateNames(entries.filter((e) => e.isFile()).map((e) => e.name)) }),
        (e: unknown) => ({ folder, names: [], problem: e instanceof Error ? e.message : String(e) }),
      );
    }
    // The rule has changed in the meantime; whoever changed it has asked again
    if (folder !== this.#rules.current.templateFolder) return this.current;
    if (JSON.stringify(next) !== JSON.stringify(this.current)) {
      this.current = next;
      for (const listener of this.#listeners) listener();
    }
    return next;
  }

  async read(name: string): Promise<Template> {
    const folder = this.#rules.current.templateFolder;
    if (folder === undefined) throw new WinSpaceError("TEMPLATE_UNAVAILABLE", "Your company offers no templates on this computer.");
    const text = await this.#ask(folder, async () => {
      const file = await fs.open(path.join(folder, `${name}.yaml`));
      try {
        if ((await file.stat()).size > MAX_SIZE) throw new Error(`${name}.yaml is too large for a template.`);
        return await file.readFile("utf8");
      } finally {
        await file.close();
      }
    });
    return { name, text };
  }

  async #ask<T>(folder: string, action: () => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    let late = false;
    const answer = this.#last.then(() => {
      if (late) throw new Error("not needed any more");
      return action();
    });
    this.#last = answer.catch(() => undefined);
    try {
      return await Promise.race([answer, new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          late = true;
          reject(new Error(`no answer within ${this.#limit / 1000} seconds`));
        }, this.#limit);
      })]);
    } catch (e) {
      const share = /^[\\/]{2}/.test(folder) ? " Through SSH or a tunnel, Windows may not pass your login on to another server." : "";
      throw new WinSpaceError("TEMPLATE_UNAVAILABLE", `The templates of your company in ${folder} cannot be read: ${(e instanceof Error ? e.message : String(e)).replace(/\.$/, "")}.${share}`, { cause: e });
    } finally {
      clearTimeout(timer);
    }
  }
}

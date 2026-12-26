import { execFileSync } from "node:child_process";
import { RULES_KEY } from "../src/core/rules.ts";

/** Rules need administrator rights and hold for the whole computer: only on the servers of the CI. */
export const canSetRules = process.platform === "win32" && process.env.GITHUB_ACTIONS === "true";
const reg = (...args: string[]) => execFileSync("reg.exe", args, { stdio: "ignore", windowsHide: true });
const key = `HKLM\\${RULES_KEY}`;

export async function withRules<T>(values: Record<string, string | string[]>, action: () => Promise<T>): Promise<T> {
  if (!canSetRules) throw new Error("not allowed on this computer");
  try {
    for (const [name, value] of Object.entries(values)) {
      reg("add", key, "/v", name, "/t", Array.isArray(value) ? "REG_MULTI_SZ" : "REG_SZ", "/d", Array.isArray(value) ? value.join("\\0") : value, "/f", "/reg:64");
    }
    return await action();
  } finally {
    reg("delete", key, "/f", "/reg:64");
  }
}

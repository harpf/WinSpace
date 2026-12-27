import type { Config } from "./config.ts";

/** One test run: a version of PowerShell and, with "powershell.testMatrix", versions of modules. */
export interface Combination {
  /** Unique in a configuration, also the name in the lock file: "5.1" or "5.1, dbatools 2.1.0". */
  id: string;
  /** For people. */
  label: string;
  powershell: string;
  /** Only the modules of the matrix. */
  modules: Record<string, string>;
  /** The same versions as in terminals, so it needs no entries of its own in the lock file. */
  usual: boolean;
}

/** More are probably a mistake: every run creates a space. */
export const MAX_COMBINATIONS = 50;

/** All test runs of a configuration, in the order of the file. Without a matrix one for each version of PowerShell. */
export function combinationsOf({ tools, powershell: { testMatrix, dependencies } }: Config): Combination[] {
  let modules: Record<string, string>[] = [{}];
  for (const [name, versions] of Object.entries(testMatrix.dependencies)) modules = modules.flatMap((m) => versions.map((v) => ({ ...m, [name]: v })));
  const configured = new Map(dependencies.map((d) => [d.name, d.version]));
  return (testMatrix.powershell ?? tools.powershell).flatMap((powershell) => modules.map((m) => {
    const id = [powershell, ...Object.entries(m).map(([n, v]) => `${n} ${v}`)].join(", ");
    return { id, label: `PowerShell ${id}`, powershell, modules: m, usual: tools.powershell.includes(powershell) && Object.entries(m).every(([n, v]) => configured.get(n) === v) };
  }));
}

/** The configuration for the space of one test run. */
export function applyCombination(config: Config, { powershell, modules }: Combination): Config {
  const { tools, powershell: ps } = config;
  const five = [...tools.powershell, ...(ps.testMatrix.powershell ?? [])].includes("5.1");
  const seven = powershell === "5.1" ? tools.powershell.filter((v) => v !== "5.1") : [powershell];
  return {
    ...config,
    // 5.1 stays in the list for tests in 7, see prepareSpace
    tools: { ...tools, powershell: [...(five ? ["5.1"] : []), ...seven] },
    powershell: { ...ps, dependencies: ps.dependencies.map((d) => ({ ...d, version: modules[d.name] ?? d.version })) },
  };
}

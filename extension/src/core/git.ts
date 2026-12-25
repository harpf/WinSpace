import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";

/** Questions about a project that decide whether a folder may be deleted. */
export interface GitInfo {
  isIgnored(relativePath: string): Promise<boolean>;
  hasTrackedFiles(relativePath: string): Promise<boolean>;
}

/**
 * Looks for Git in PATH only. Starting just "git" would also search the current
 * folder on Windows, so a project could bring its own git.exe.
 */
export async function findGit(env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH");
  for (const dir of (key ? env[key] ?? "" : "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, process.platform === "win32" ? "git.exe" : "git");
    if (await fs.stat(file).then((s) => s.isFile(), () => false)) return file;
  }
  return undefined;
}

export function gitInfo(git: string, project: string): GitInfo {
  // Without variables such as GIT_DIR, which would point to another repository
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith("GIT_")));
  const run = (args: string[]) => new Promise<{ code: number; stdout: string }>((resolve, reject) => {
    execFile(git, ["-c", "core.fsmonitor=false", ...args], {
      cwd: project, windowsHide: true, maxBuffer: 1 << 20,
      env: { ...env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
    }, (error, stdout, stderr) => {
      const code = error ? error.code : 0;
      // 0 and 1 are answers of "check-ignore", everything else is a failure
      if (code === 0 || code === 1) resolve({ code, stdout });
      else reject(new Error(stderr.trim() || (error?.message ?? "Git failed")));
    });
  });
  return {
    // Takes paths literally; paths that start with ":" are refused before
    isIgnored: async (p) => (await run(["check-ignore", "-q", "--", p])).code === 0,
    hasTrackedFiles: async (p) => {
      // Without "icase", Git would not find "Build/x" when asked for "build", although
      // both are the same folder on Windows
      const { code, stdout } = await run(["ls-files", "-z", "--", `:(icase,literal)${p}`]);
      if (code !== 0) throw new Error("Git could not list the tracked files");
      return stdout.length > 0;
    },
  };
}

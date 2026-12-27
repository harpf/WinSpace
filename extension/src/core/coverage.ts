import * as path from "node:path";
import { escape } from "./junit.ts";

/** A command of PowerShell. Lines and columns count from 1, the end is not part of it. */
export interface CoveredCommand {
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  hits: number;
}

export interface CoveredFile {
  file: string;
  commands: CoveredCommand[];
}

/** Adds up several runs: code only for 5.1 counts as executed if the run with 5.1 has reached it. */
export function mergeCoverage(runs: CoveredFile[][]): CoveredFile[] {
  const files = new Map<string, { file: string; commands: Map<string, CoveredCommand> }>();
  for (const { file, commands } of runs.flat()) {
    const key = process.platform === "win32" ? file.toLowerCase() : file;
    const all = files.get(key) ?? { file, commands: new Map<string, CoveredCommand>() };
    files.set(key, all);
    for (const c of commands) {
      const place = [c.line, c.column, c.endLine, c.endColumn].join();
      all.commands.set(place, { ...c, hits: c.hits + (all.commands.get(place)?.hits ?? 0) });
    }
  }
  return [...files.values()].sort((a, b) => a.file.localeCompare(b.file))
    .map(({ file, commands }) => ({ file, commands: [...commands.values()].sort((a, b) => a.line - b.line || a.column - b.column) }));
}

export interface CoverageSummary {
  /** Rounded down, so that 100 means everything. */
  percent: number;
  commands: number;
  executed: number;
}

export function summarize(files: CoveredFile[]): CoverageSummary {
  const all = files.flatMap((f) => f.commands);
  const executed = all.filter((c) => c.hits > 0).length;
  return { percent: all.length === 0 ? 100 : Math.floor((executed / all.length) * 100), commands: all.length, executed };
}

/** Lines with at least one command that was never executed. */
export const missedLines = ({ commands }: CoveredFile): number[] => [...new Set(commands.filter((c) => c.hits === 0).map((c) => c.line))];

/** Format of Cobertura, which many CI servers can show. It knows lines but no parts of them. */
export function toCobertura(project: string, files: CoveredFile[], time: Date): string {
  let [valid, covered] = [0, 0];
  const classes = files.map((f) => {
    const lines = new Map<number, number>();
    // A line counts as executed only if all of its commands were
    for (const c of f.commands) lines.set(c.line, Math.min(c.hits, lines.get(c.line) ?? c.hits));
    const hit = [...lines.values()].filter((h) => h > 0).length;
    valid += lines.size;
    covered += hit;
    const name = escape(path.relative(project, f.file).replaceAll("\\", "/"));
    return `        <class name="${name}" filename="${name}" line-rate="${rate(hit, lines.size)}" branch-rate="1" complexity="0">
          <methods/>
          <lines>
${[...lines].map(([number, hits]) => `            <line number="${number}" hits="${hits}"/>`).join("\n")}
          </lines>
        </class>`;
  });
  const rates = `line-rate="${rate(covered, valid)}" branch-rate="1"`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<coverage ${rates} lines-covered="${covered}" lines-valid="${valid}" branches-covered="0" branches-valid="0" complexity="0" version="1" timestamp="${time.getTime()}">
  <sources>
    <source>${escape(project)}</source>
  </sources>
  <packages>
    <package name="PowerShell" ${rates} complexity="0">
      <classes>
${classes.join("\n")}
      </classes>
    </package>
  </packages>
</coverage>
`;
}

const rate = (part: number, all: number) => (all === 0 ? 1 : part / all).toFixed(4);

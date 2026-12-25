/** Versions of PowerShell modules: two to four numbers and an optional suffix. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [split(a), split(b)];
  for (let i = 0; i < 4; i++) {
    const d = (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  if (x.suffix === y.suffix) return 0;
  // A version with a suffix comes before the finished one
  if (x.suffix === "") return 1;
  if (y.suffix === "") return -1;
  return x.suffix < y.suffix ? -1 : 1;
}

function split(version: string): { numbers: number[]; suffix: string } {
  const [numbers = "", ...suffix] = version.split("-");
  return { numbers: numbers.split(".").map(Number), suffix: suffix.join("-").toLowerCase() };
}

/** What another module demands. Without limits every version fits. */
export interface VersionRange {
  min?: string;
  minExclusive?: boolean;
  max?: string;
  maxExclusive?: boolean;
}

export function satisfies(version: string, range: VersionRange): boolean {
  if (range.min !== undefined) {
    const d = compareVersions(version, range.min);
    if (d < 0 || (d === 0 && range.minExclusive)) return false;
  }
  if (range.max !== undefined) {
    const d = compareVersions(version, range.max);
    if (d > 0 || (d === 0 && range.maxExclusive)) return false;
  }
  return true;
}

const VERSION = /^\d+(\.\d+){0,3}(-[0-9A-Za-z.-]+)?$/;

/** NuGet notation: "1.0" is a minimum, "[1.0]" exact, "[1.0,2.0)" a range. */
export function parseRange(text: string): VersionRange | undefined {
  const value = text.trim();
  if (value === "") return {};
  if (VERSION.test(value)) return { min: value };
  const match = /^([[(])\s*([^,\])]*?)\s*(?:(,)\s*([^,\])]*?)\s*)?([\])])$/.exec(value);
  if (!match) return undefined;
  const [, open, first = "", comma, second = "", close] = match;
  if ([first, second].some((v) => v !== "" && !VERSION.test(v))) return undefined;
  if (comma === undefined) return open === "[" && close === "]" && first !== "" ? { min: first, max: first } : undefined;
  return {
    ...(first !== "" && { min: first, minExclusive: open === "(" }),
    ...(second !== "" && { max: second, maxExclusive: close === ")" }),
  };
}

export function describeRange({ min, max, minExclusive, maxExclusive }: VersionRange): string {
  if (min !== undefined && min === max) return `version ${min}`;
  const parts = [
    min !== undefined && `${minExclusive ? "newer than" : "at least"} ${min}`,
    max !== undefined && `${maxExclusive ? "older than" : "at most"} ${max}`,
  ].filter((p) => p !== false);
  return parts.length > 0 ? parts.join(" and ") : "any version";
}

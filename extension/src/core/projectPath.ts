/**
 * Checks a path from winspace.yaml that must stay inside the project.
 * Returns its segments, or a reason why it is refused.
 */
export function parseProjectPath(value: string): { segments: string[] } | { reason: string } {
  if (/^[\\/]/.test(value) || /^[A-Za-z]:/.test(value)) return { reason: "must be relative to the project" };
  const segments: string[] = [];
  for (const segment of value.split(/[\\/]/)) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") return { reason: "must not contain \"..\"" };
    // Windows drops trailing dots and spaces, so ".git." would mean ".git"
    if (/[. ]$/.test(segment)) return { reason: `"${segment}" ends with a dot or space` };
    // eslint-disable-next-line no-control-regex
    if (/[<>:"|?*\u0000-\u001f]/.test(segment)) return { reason: `"${segment}" contains characters that are not allowed` };
    segments.push(segment);
  }
  if (segments.length === 0) return { reason: "must not be the project folder itself" };
  return { segments };
}

/** Additional rules for folders that are deleted, see section 11 of the technical plan. */
export function parseCleanPath(value: string): { segments: string[] } | { reason: string } {
  const result = parseProjectPath(value);
  if ("reason" in result) return result;
  for (const segment of result.segments) {
    if (segment.toLowerCase() === ".git") return { reason: "must not contain \".git\"" };
    // Short names such as GIT~1 can point to .git
    if (/~\d/.test(segment)) return { reason: `"${segment}" looks like a short name of Windows` };
  }
  return result;
}

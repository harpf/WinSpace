// Deletes old workflow runs, builds, caches and releases of this repository, so that they do
// not use up the storage of the account. Without --delete it only shows what it would do.
import { execFileSync } from "node:child_process";

const KEEP = {
  runDays: 14, // younger runs always stay ...
  runs: 5, // ... and the newest ones of every workflow
  artifacts: 5, // newest builds with the same name
  releases: 5, // finished ones and previews counted separately
};
const repo = `repos/${process.env.GITHUB_REPOSITORY ?? "harpf/WinSpace"}`;
const really = process.argv.includes("--delete");
const gh = (...args) => execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const list = (path, field) => gh("--paginate", `${repo}/${path}?per_page=100`, "--jq", `${field}[] | @json`).split("\n").filter(Boolean).map((line) => JSON.parse(line));
const newestFirst = (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at);
/** Everything after the first "keep" entries of each group. */
const surplus = (entries, groupOf, keep) => {
  const seen = new Map();
  return entries.toSorted(newestFirst).filter((entry) => {
    const n = (seen.get(groupOf(entry)) ?? 0) + 1;
    seen.set(groupOf(entry), n);
    return n > keep;
  });
};

let failed = 0;
function clean(what, find, path, name) {
  let entries;
  try {
    entries = find();
  } catch (e) {
    failed++;
    return console.log(`::warning title=${what}::cannot be listed: ${String(e.stderr || e.message).trim().split("\n")[0]}`);
  }
  let deleted = 0;
  for (const entry of entries) {
    if (!really) console.log(`would delete ${what}: ${name(entry)}`);
    else {
      try {
        gh("-X", "DELETE", `${repo}/${path}/${entry.id}`);
        deleted++;
      } catch (e) {
        failed++;
        console.log(`::warning title=${what}::${name(entry)} was not deleted: ${String(e.stderr || e.message).trim().split("\n")[0]}`);
      }
    }
  }
  console.log(`::notice title=${what}::${really ? `${deleted} deleted` : `${entries.length} would be deleted`}`);
}

clean("builds", () => surplus(list("actions/artifacts", ".artifacts"), (a) => a.name, KEEP.artifacts), "actions/artifacts", (a) => `${a.name} of ${a.created_at}`);
clean("workflow runs", () => {
  const limit = Date.now() - KEEP.runDays * 24 * 60 * 60 * 1000;
  return surplus(list("actions/runs", ".workflow_runs"), (r) => r.workflow_id, KEEP.runs).filter((r) => r.status === "completed" && Date.parse(r.created_at) < limit);
}, "actions/runs", (r) => `${r.name} #${r.run_number} of ${r.created_at}`);
clean("caches", () => {
  // Branches cannot use each other's caches, so those of finished work are useless
  const open = new Set(["refs/heads/main", ...list("pulls", "").map((p) => `refs/pull/${p.number}/merge`)]);
  return list("actions/caches", ".actions_caches").filter((c) => !open.has(c.ref));
}, "actions/caches", (c) => `${c.key} of ${c.ref}`);
// The tags stay, so every version can still be built from the source
clean("releases", () => surplus(list("releases", "").filter((r) => !r.draft), (r) => r.prerelease, KEEP.releases), "releases", (r) => r.tag_name);
process.exitCode = really && failed > 0 ? 1 : 0;

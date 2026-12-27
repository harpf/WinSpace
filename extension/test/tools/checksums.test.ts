import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { it } from "node:test";
it("trial 2.1", { skip: process.platform !== "win32" }, async () => {
  const say = (t: string) => console.log(`TRIAL ${t}`);
  const dir = fs.mkdtempSync(path.join(tmpdir(), "ws ä-"));
  const env = { SystemRoot: process.env.SystemRoot, TEMP: dir, TMP: dir, PATH: "C:\\Windows\\System32", APPDATA: dir, LOCALAPPDATA: dir, USERPROFILE: dir };
  const sh = (name: string, file: string, args: string[]) => {
    const t = performance.now();
    const r = spawnSync(file, args, { env, cwd: dir, encoding: "utf8" });
    say(`${name}: ${r.status} ${Math.round(performance.now() - t)} ms ${(r.stdout + r.stderr).trim().replace(/\s+/g, " ").slice(0, 330)} ${r.error?.message ?? ""}`);
  };
  const load = async (url: string, name: string) => {
    const data = Buffer.from(await (await fetch(url)).arrayBuffer());
    fs.writeFileSync(path.join(dir, name), data);
    return { sha: createHash("sha256").update(data).digest("hex"), mb: Math.round(data.length / 1e6) };
  };
  const unpack = (name: string, to: string) => { fs.mkdirSync(path.join(dir, to)); sh(`unpack ${name}`, "C:\\Windows\\System32\\tar.exe", ["-xf", path.join(dir, name), "-C", path.join(dir, to)]); };
  let url: string | undefined = "https://www.python.org/ftp/python/index-windows.json";
  const all: any[] = [];
  for (let page = 0; url && page < 20; page++) {
    const r: Response = await fetch(url);
    const text = await r.text();
    const j = JSON.parse(text);
    say(`index ${url} ${r.status} ${text.length} bytes, ${j.versions.length} entries, next ${j.next}`);
    all.push(...j.versions);
    url = j.next ? new URL(j.next, url).href : undefined;
  }
  const core = all.filter((v) => v.company === "PythonCore" && /^pythoncore-\d+\.\d+-64$/.test(v.id));
  const byMinor = new Map<string, string[]>();
  for (const v of core) { const k = v.id; byMinor.set(k, [...(byMinor.get(k) ?? []), `${v["sort-version"]}${v.hash?.sha256 ? "" : "(no hash)"}`]); }
  for (const [k, v] of byMinor) say(`${k}: ${v.length} versions ${v.join(" ")}`);
  for (const wanted of [core.find((v) => /^3\.14\.\d+$/.test(v["sort-version"])), core.find((v) => /^3\.12\.\d+$/.test(v["sort-version"]))]) {
    if (!wanted) { say("not found"); continue; }
    const v = wanted["sort-version"];
    say(`entry ${JSON.stringify({ url: wanted.url, hash: wanted.hash, id: wanted.id })}`);
    const got = await load(wanted.url, `p${v}.zip`);
    say(`python ${v}: ${got.mb} MB, checksum ${got.sha === wanted.hash?.sha256}`);
    unpack(`p${v}.zip`, `p${v}`);
    const exe = path.join(dir, `p${v}`, "python.exe");
    say(`top: ${fs.readdirSync(path.join(dir, `p${v}`)).slice(0, 25).join(" ")}`);
    sh("version", exe, ["-c", "import sys,ssl,sqlite3,site; print(sys.version, sys.prefix, site.getusersitepackages(), ssl.OPENSSL_VERSION)"]);
    sh("pip", exe, ["-m", "pip", "--version"]);
    sh("venv", exe, ["-m", "venv", "v" + v]);
    sh("venv pip install", path.join(dir, "v" + v, "Scripts", "python.exe"), ["-m", "pip", "install", "--no-cache-dir", "six==1.17.0"]);
  }
  for (const v of ["3.14.0", "3.12.7", "3.12.10"]) {
    const reg = await fetch(`https://api.nuget.org/v3/registration5-semver1/python/${v}.json`).then((r) => r.json()).catch((e) => ({ error: String(e) }));
    const cat = reg.catalogEntry ? await fetch(reg.catalogEntry).then((r) => r.json()) : {};
    say(`nuget ${v}: ${cat.packageHashAlgorithm} ${String(cat.packageHash).slice(0, 20)} ${cat.packageSize}`);
  }
  for (const [tag, asset] of [["v2.56.1.windows.2", "MinGit-2.56.1.2-64-bit.zip"], ["v2.47.1.windows.1", "MinGit-2.47.1-64-bit.zip"]]) {
    const r = await fetch(`https://api.github.com/repos/git-for-windows/git/releases/tags/${tag}`);
    say(`api ${r.status}, limit ${r.headers.get("x-ratelimit-limit")}, left ${r.headers.get("x-ratelimit-remaining")}`);
    const j = r.ok ? await r.json() : { assets: [], body: "" };
    const row = String(j.body).split("\n").find((l) => l.includes(asset!)) ?? "";
    const listed = /[0-9a-f]{64}/.exec(row)?.[0];
    const digest = j.assets.find((a: any) => a.name === asset)?.digest;
    const got = await load(`https://github.com/git-for-windows/git/releases/download/${tag}/${asset}`, asset!);
    say(`git ${tag}: ${got.mb} MB, notes ${listed === undefined ? "missing" : listed === got.sha}, digest ${digest ? digest === `sha256:${got.sha}` : "missing"}`);
    unpack(asset!, tag!);
    sh("git", path.join(dir, tag!, "cmd", "git.exe"), ["--version"]);
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
});

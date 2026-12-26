// Runs WinSpace in the server part of VS Code with a browser as client. Remote-SSH and
// Remote Tunnels use the same server. A proxy between both can cut the connection.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { access, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import * as net from "node:net";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { startRepository } from "../repositoryServer.ts";
import { makeZip } from "../unit/zip.ts";
import { startBrowser, until } from "./browser.mjs";

const windows = process.platform === "win32";
const root = path.resolve(import.meta.dirname, "../..");
const tmp = await realpath(await mkdtemp(path.join(tmpdir(), "ws-")));
const [project, spacesRoot, data, extensions] = ["my project", "root", "server data", "extensions"].map((n) => path.join(tmp, n));
const spacesFolder = path.join(spacesRoot, "spaces");
/** How long VS Code waits for a client. Three hours without this option. */
const GRACE_S = 25;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const start = Date.now();
const step = (text) => console.log(`ok ${text} (${Math.round((Date.now() - start) / 1000)} s)`);

async function downloadServer() {
  const platform = windows ? "server-win32-x64-web" : "server-linux-x64-web";
  const info = await (await fetch(`https://update.code.visualstudio.com/api/update/${platform}/stable/latest`)).json();
  const archive = Buffer.from(await (await fetch(info.url)).arrayBuffer());
  assert.equal(createHash("sha256").update(archive).digest("hex"), info.sha256hash);
  const file = path.join(tmp, windows ? "server.zip" : "server.tgz");
  await writeFile(file, archive);
  const folder = path.join(tmp, "server");
  await mkdir(folder);
  // The tar of Windows reads zip files too
  execFileSync(windows ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar", ["-xf", file, "-C", folder, "--strip-components=1"]);
  step(`server ${info.name ?? info.productVersion} is unpacked`);
  return folder;
}

/** Passes everything on until it is cut. */
function createProxy(target) {
  const open = new Set();
  let cut = false;
  const server = net.createServer((client) => {
    if (cut) return client.destroy();
    const upstream = net.connect(target, "127.0.0.1");
    for (const s of [client, upstream]) {
      open.add(s);
      s.on("error", () => undefined);
      s.on("close", () => {
        open.delete(s);
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  });
  return {
    listen: () => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port))),
    cut() {
      cut = true;
      for (const s of open) s.destroy();
    },
    restore: () => (cut = false),
    close: () => server.close(),
  };
}

const spaces = () => readdir(spacesFolder).catch(() => []);
const exists = (file) => access(file).then(() => true, () => false);
const isRunning = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

let server, browser, proxy, page, repository;
/** VS Code opens unknown folders in restricted mode, without a question. */
async function trust() {
  await until("restricted mode", async () => /Restricted Mode/.test(await page.text()), 120_000);
  await until("project is trusted", async () => {
    await sleep(1000);
    const text = await page.text();
    if (/You trust this folder/.test(text) || !/Restricted Mode/.test(text)) return true;
    // Asked when VS Code wants to open the terminals of the last visit
    if (await page.tryClick(".monaco-button", "/^Trust Folder/")) return false;
    await page.tryClick("a, .monaco-button", /Workspace Trust\n/.test(text) ? "/^Trust$/" : "/^Manage$/");
  });
  // The view lies above everything and takes all keys
  await until("view about trust is closed", async () => {
    await page.press("Escape");
    await sleep(1000);
    return page.evaluate("document.querySelector('.modal-editor-part') === null");
  });
}
let output = "";
try {
  await cp(path.join(root, "test/integration/project"), project, { recursive: true });
  await mkdir(path.join(data, "data", "Machine"), { recursive: true });
  await writeFile(path.join(data, "data", "Machine", "settings.json"), JSON.stringify({ "winspace.root": spacesRoot, "winspace.allowHttpFor": ["127.0.0.1"] }));
  const folder = process.env.SERVER_PATH ?? await downloadServer();
  const node = path.join(folder, windows ? "node.exe" : "node");
  const main = [path.join(folder, "out", "server-main.js"), "--accept-server-license-terms", "--telemetry-level=off", `--server-data-dir=${data}`, `--extensions-dir=${extensions}`];
  const installed = execFileSync(node, [...main, "--install-extension", path.join(root, "winspace.vsix")], { encoding: "utf8" });
  assert.match(installed, /successfully installed/);
  const probe = path.join(tmp, "probe.vsix");
  execFileSync(process.execPath, [path.join(root, "node_modules/@vscode/vsce/vsce"), "package", "--no-dependencies", "--allow-missing-repository", "--skip-license", "--out", probe], { cwd: path.join(import.meta.dirname, "probe"), stdio: "ignore" });
  execFileSync(node, [...main, "--install-extension", probe], { stdio: "ignore" });
  step("extension is installed on the server");

  const port = await new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
  server = spawn(node, [...main, "--host=127.0.0.1", `--port=${port}`, "--without-connection-token", `--reconnection-grace-time=${GRACE_S}`], { stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [server.stdout, server.stderr]) s.setEncoding("utf8").on("data", (t) => (output += t));
  await until("server answers", async () => (await fetch(`http://127.0.0.1:${port}/version`)).ok);
  proxy = createProxy(port);
  const address = `http://127.0.0.1:${await proxy.listen()}/?folder=${encodeURI(`/${project.replaceAll("\\", "/").replace(/^\//, "")}`)}`;
  browser = await startBrowser(path.join(tmp, "browser"));

  page = await browser.open(address);
  await until("restricted mode", async () => /Restricted Mode/.test(await page.text()), 120_000);
  await sleep(6000);
  assert.deepEqual(await spaces(), [], "nothing may run before the project is trusted");
  step("nothing starts before the project is trusted");
  await trust();

  const lock = path.join(project, "winspace.lock");
  await until("space is ready", () => exists(lock), 180_000);
  const [first] = await spaces();
  assert.equal((await spaces()).length, 1);
  const owner = Number(first.split("-")[0]);
  await until("status bar", async () => /WinSpace/.test(await page.evaluate("document.querySelector('.statusbar')?.innerText ?? ''")));
  step("a space starts on the server");

  /** Types a line into the terminal and waits for the file that it writes. */
  let answers = 0;
  const inTerminal = async () => {
    const file = path.join(tmp, `answer-${++answers}.txt`);
    await page.click(".terminal-wrapper.active .xterm-screen", "/^/");
    await page.type(`[IO.File]::WriteAllText('${file}', "$env:WINSPACE|$PID|END")`);
    await page.press("Enter");
    const [space, pid] = (await until(`terminal answers ${file}`, async () => {
      const text = await readFile(file, "utf8");
      return text.endsWith("END") && text;
    }, 90_000)).split("|");
    return { space: path.basename(space), pid: Number(pid) };
  };
  const openTerminal = async () => {
    await page.command("WinSpace: Open Terminal");
    await until("list of shells", async () => /Which shell/.test(await page.evaluate("document.querySelector('.quick-input-widget input')?.placeholder ?? ''")));
    await page.press("Enter");
    await until("terminal", () => page.evaluate("document.querySelector('.terminal-wrapper.active .xterm-screen') !== null"));
    await sleep(5000);
  };
  await openTerminal();
  const before = await inTerminal();
  assert.equal(before.space, first);
  step("terminal works in the browser");

  const probed = async () => {
    const file = path.join(tmp, "probe.json");
    await rm(file, { force: true });
    await page.command("WinSpace Test: Run Probe");
    return JSON.parse(await until("probe", async () => (await readFile(file, "utf8")) || undefined));
  };
  const seen = await probed();
  assert.equal(seen.scheme, "file");
  assert.ok(seen.remote, "WinSpace recognizes a remote connection by this name");
  // If one of these changes, WinSpace can treat remote windows like local ones
  assert.match(seen.trash, /does not support it/);
  assert.match(seen.reveal, /not found/);
  step("no recycle bin and no file explorer in the browser, as expected");

  proxy.cut();
  await sleep(12_000);
  assert.deepEqual(await spaces(), [first], "a short interruption must not end the space");
  assert.ok(isRunning(before.pid) && isRunning(owner));
  proxy.restore();
  await until("connected again", async () => !/Attempting to reconnect|Cannot reconnect|Disconnected/i.test(await page.text()), 90_000);
  await sleep(2000);
  const after = await inTerminal();
  assert.deepEqual(after, before);
  step("space and terminal survive a lost connection");

  // Reload: the old window says goodbye, the new one gets an empty space
  await page.evaluate("location.reload()").catch(() => undefined);
  const second = await until("new space after reload", async () => (await spaces()).find((s) => s !== first), 180_000);
  await until("old space is gone after reload", async () => !(await spaces()).includes(first), 60_000);
  await until("old terminal has ended", () => !isRunning(before.pid));
  step("reload replaces the space");
  await sleep(8000);
  await openTerminal();
  const inSecond = await inTerminal();
  assert.equal(inSecond.space, second);

  await page.close();
  await until("space is gone after closing", async () => (await spaces()).length === 0, (GRACE_S + 60) * 1000);
  await until("owner has ended", () => !isRunning(Number(second.split("-")[0])));
  assert.ok(!isRunning(inSecond.pid));
  step("closing the page deletes the space");

  page = await browser.open(address);
  const third = await until("space after opening again", async () => (await spaces())[0], 180_000);
  await sleep(10_000);
  await openTerminal();
  const inThird = await inTerminal();
  assert.equal(inThird.space, third);
  proxy.cut();
  const pid = Number(third.split("-")[0]);
  await until("VS Code gives up", () => !isRunning(pid), (GRACE_S + 90) * 1000);
  await sleep(1000);
  assert.deepEqual([await spaces(), isRunning(inThird.pid)], [[], false]);
  proxy.restore();
  browser.close();
  browser = await startBrowser(path.join(tmp, "browser 2"));
  page = await browser.open(address);
  await trust();
  await until("leftovers are gone", async () => {
    const now = await spaces();
    return now.length === 1 && now[0] !== third;
  }, 180_000);
  step("after a connection that never came back, nothing stays behind");

  const [fourth] = await spaces();
  await sleep(10_000);
  await page.command("WinSpace: Open Form");
  await until("form in the browser", () => browser.frameText(/webview/, "This form changes winspace.yaml"));
  step("form works in the browser");
  await openTerminal();
  const inFourth = await inTerminal();
  assert.equal(inFourth.space, fourth);
  process.kill(Number(fourth.split("-")[0]));
  await until("VS Code starts the extensions again", async () => (await spaces()).some((s) => s !== fourth), 180_000);
  await until("terminal of the old space has ended", () => !isRunning(inFourth.pid));
  await until("old space is gone", async () => !(await spaces()).includes(fourth));
  assert.ok((await probed()).terminals.every((t) => !t.space));
  step("after a crash of the extensions, the old space and its terminals are gone");

  const token = "s3cret-t0ken";
  const nuspec = "<package><metadata><id>Company.Tools</id><version>1.0.0</version></metadata></package>";
  repository = await startRepository({ "Company.Tools": { "1.0.0": makeZip([{ name: "Company.Tools.nuspec", content: nuspec }, { name: "Company.Tools.psd1", content: "@{ ModuleVersion = '1.0.0' }" }]) } }, `me:${token}`);
  const yaml = path.join(project, "winspace.yaml");
  const loaded = () => repository.asked.filter((a) => a.endsWith(".nupkg")).length;
  await sleep(10_000);
  await writeFile(yaml, `${(await readFile(yaml, "utf8")).trimEnd()}\n    Company.Tools: { version: "1.0.0", repository: company }\n  repositories: { company: "${repository.v3}" }\n`);
  await sleep(3000);
  const quickInput = () => page.evaluate("[...document.querySelectorAll('.quick-input-widget')].filter((e) => e.getClientRects().length > 0).map((e) => e.innerText).join()");
  const login = async (title, user, secret) => {
    await until(title, async () => (await quickInput()).includes(title), 120_000);
    assert.ok((await quickInput()).includes(repository.v3), "the address must be visible");
    await page.type(user);
    await page.press("Enter");
    await until("field for the token", () => page.evaluate("document.querySelector('.quick-input-widget input[type=password]') !== null"));
    await page.type(secret);
    await page.press("Enter");
  };
  await page.command("WinSpace: Renew Space");
  await login("Login for", "me", "wrong");
  await login("Login refused", "me", token);
  await until("module is loaded with the login", async () => (await readFile(lock, "utf8")).includes("Company.Tools"), 120_000);
  assert.ok(loaded() > 0);
  step("a repository asks for a login, and a wrong one is asked for again");

  let before2 = loaded();
  await sleep(5000);
  await page.command("WinSpace: Renew Space");
  await until("module is loaded again", () => loaded() > before2, 120_000);
  await sleep(8000);
  assert.doesNotMatch(await quickInput(), /Login/);
  step("the stored login is used without a question");

  await openTerminal();
  const environment = path.join(tmp, "environment.txt");
  await page.click(".terminal-wrapper.active .xterm-screen", "/^/");
  await page.type(`[IO.File]::WriteAllText('${environment}', ((Get-ChildItem env: | ForEach-Object { $_.Name + '=' + $_.Value }) -join '|') + 'END')`);
  await page.press("Enter");
  await until("environment", async () => (await readFile(environment, "utf8")).endsWith("END"), 60_000);
  const secrets = [token, Buffer.from(`me:${token}`).toString("base64")];
  assert.ok(!secrets.some((s) => output.includes(s)), "the output of the server contains the login");
  for (const place of [environment, project, spacesRoot, path.join(data, "data", "logs")]) {
    const files = place === environment ? [environment] : (await readdir(place, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
    assert.ok(files.length > 0);
    for (const file of files) {
      const content = await readFile(file).catch(() => Buffer.alloc(0));
      assert.ok(!secrets.some((s) => content.includes(s)), `${file} contains the login`);
    }
  }
  step("the login is neither in the project nor in the space, its environment or the log");

  await page.command("WinSpace: Delete Stored Login");
  await until("list of logins", async () => (await quickInput()).includes(repository.v3));
  await page.click(".quick-input-list .monaco-list-row", "/127/");
  await page.press("Enter");
  await sleep(2000);
  before2 = loaded();
  await page.command("WinSpace: Renew Space");
  await until("question after deleting", async () => (await quickInput()).includes("Login for"), 120_000);
  await page.press("Escape");
  await until("message about the missing login", async () => /needs a login/.test(await page.text()), 60_000);
  assert.equal(loaded(), before2);
  await until("no space without the module", async () => (await spaces()).length === 0, 60_000);
  step("a deleted login is asked for again, and cancelling stops the start");
  console.log("ALL OK");
} catch (e) {
  console.error(e);
  console.log("SPACES", await spaces());
  for (const s of await spaces()) console.log("FILES", s, (await readdir(path.join(spacesFolder, s), { recursive: true })).length, (await readdir(path.join(spacesFolder, s))).join());
  console.log("PAGE", await page?.text().catch(String));
  console.log("SERVER", output.slice(-3000));
  const logs = path.join(data, "data", "logs");
  if (existsSync(logs)) for (const f of await readdir(logs, { recursive: true })) if (/WinSpace.*\.log$|remoteexthost\.log$/.test(f)) console.log("LOG", f, (await readFile(path.join(logs, f), "utf8")).slice(-2500));
  process.exitCode = 1;
} finally {
  proxy?.cut();
  proxy?.close();
  repository?.close();
  browser?.close();
  server?.kill();
  await sleep(2000);
  await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => undefined);
  process.exit();
}

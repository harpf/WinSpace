'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const S = require('./space');

const FALLBACK_PWSH = '7.6.11';
const terminals = new Map(); // Terminal -> { dir, edition, folder }
let controller, status;

const setting = k => vscode.workspace.getConfiguration('psSpace').get(k);
const configured = () => (vscode.workspace.workspaceFolders || []).filter(f => fs.existsSync(path.join(f.uri.fsPath, S.CONFIG)));

async function pickFolder(list, text) {
  if (list.length < 2) return list[0];
  const active = vscode.window.activeTextEditor && vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri);
  if (active && list.includes(active)) return active;
  const p = await vscode.window.showQuickPick(list.map(f => ({ label: f.name, f })), { placeHolder: text });
  return p && p.f;
}

async function executable(edition, config) {
  if (edition === '5.1') {
    const exe = setting('windowsPowerShellPath') || S.windowsPowerShell();
    if (!fs.existsSync(exe)) throw new Error('Windows PowerShell 5.1 gibt es nur unter Windows.');
    return exe;
  }
  if (setting('pwshPath')) return setting('pwshPath');
  const version = config.powershell7 || FALLBACK_PWSH;
  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `PS Space: PowerShell ${version} wird vorbereitet ...` },
    () => S.ensurePwsh(version));
}

async function openTerminal(edition, folder) {
  folder = folder || await pickFolder(configured(), 'Für welches Projekt?');
  if (!folder) {
    const a = await vscode.window.showInformationMessage('Dieses Projekt ist noch nicht für PS Space eingerichtet.', 'Jetzt einrichten');
    if (a) await init();
    return;
  }
  // Der Space enthält den gespeicherten Stand, deshalb vorher speichern.
  await vscode.workspace.saveAll(false);
  const project = folder.uri.fsPath;
  const config = S.readConfig(project);
  const exe = await executable(edition, config);
  const s = await S.createSpace({ project, config, exe, gallery: setting('galleryUrl'), mode: 'terminal' });
  const t = vscode.window.createTerminal({
    name: `Space ${edition === '7' ? 'PS 7' : 'PS 5.1'}`, shellPath: exe, shellArgs: s.args, cwd: project,
    env: s.env, strictEnv: true, isTransient: true, iconPath: new vscode.ThemeIcon('terminal-powershell'),
  });
  terminals.set(t, { dir: s.dir, edition, folder });
  t.show();
  return t;
}

async function renew() {
  let t = vscode.window.activeTerminal;
  if (!terminals.has(t)) t = [...terminals.keys()].pop();
  const old = t && terminals.get(t);
  if (!old) return openTerminal('7');
  t.dispose(); // onDidCloseTerminal löscht den alten Space
  return openTerminal(old.edition, old.folder);
}

function latestPwsh() {
  return new Promise(resolve => {
    const r = https.request('https://github.com/PowerShell/PowerShell/releases/latest', { method: 'HEAD', timeout: 8000 }, res => {
      const m = /\/v(7\.\d+\.\d+)$/.exec(res.headers.location || '');
      res.resume();
      resolve(m ? m[1] : FALLBACK_PWSH);
    });
    r.on('timeout', () => r.destroy());
    r.on('error', () => resolve(FALLBACK_PWSH));
    r.end();
  });
}

async function init() {
  const all = vscode.workspace.workspaceFolders || [];
  if (!all.length) return void vscode.window.showWarningMessage('PS Space: Bitte zuerst einen Projektordner öffnen.');
  const open = all.filter(f => !configured().includes(f));
  if (!open.length) return void vscode.window.showInformationMessage(`${S.CONFIG} ist schon vorhanden.`);
  const folder = await pickFolder(open, 'Welchen Ordner einrichten?');
  if (!folder) return;
  const project = folder.uri.fsPath;
  const found = (await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*.psd1'), '**/{node_modules,.git,tests,Tests}/**', 200))
    .filter(u => /^\s*ModuleVersion\s*=/im.test(decode(fs.readFileSync(u.fsPath))))
    .map(u => path.relative(project, u.fsPath).split(path.sep).join('/')).sort();
  let module = found[0];
  if (found.length > 1) module = await vscode.window.showQuickPick(found, { placeHolder: 'Welches Modul entwickelst du?' });
  else if (!found.length) {
    const name = await vscode.window.showInputBox({
      prompt: 'Kein Modul gefunden. Name für ein neues Modul:', value: folder.name.replace(/[^A-Za-z0-9.]/g, ''),
      validateInput: v => (/^[A-Za-z][A-Za-z0-9.]*$/.test(v) ? null : 'Nur Buchstaben, Ziffern und Punkt'),
    });
    if (name) module = scaffold(project, name);
  }
  if (!module) return;
  const config = { module, editions: ['5.1', '7'], powershell7: await latestPwsh(), dependencies: { Pester: S.DEFAULT_PESTER } };
  const file = path.join(project, S.CONFIG);
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n', { flag: 'wx' });
  await vscode.window.showTextDocument(vscode.Uri.file(file));
  await refresh();
}

// Manifeste sind oft UTF-16, weil New-ModuleManifest in 5.1 so speichert.
function decode(b) { return b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le') : b.toString('utf8'); }

function scaffold(project, name) {
  const dir = path.join(project, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(project, 'tests'), { recursive: true });
  const write = (f, lines) => { if (!fs.existsSync(f)) fs.writeFileSync(f, lines.join('\r\n') + '\r\n'); };
  write(path.join(dir, `${name}.psd1`), ['@{', `    RootModule           = '${name}.psm1'`, "    ModuleVersion        = '0.1.0'", `    GUID                 = '${crypto.randomUUID()}'`,
    "    PowerShellVersion    = '5.1'", "    CompatiblePSEditions = @('Desktop', 'Core')", "    FunctionsToExport    = @('Get-Greeting')", '    CmdletsToExport      = @()', '    AliasesToExport      = @()', '}']);
  write(path.join(dir, `${name}.psm1`), ['function Get-Greeting {', '    [CmdletBinding()]', '    param([Parameter(Mandatory)][string] $Name)', '    "Hallo $Name"', '}']);
  write(path.join(project, 'tests', `${name}.Tests.ps1`), ['BeforeAll {', '    # Kommt aus dem frischen Space, nicht vom PC', `    Import-Module ${name} -Force`, '}', '', "Describe 'Get-Greeting' {",
    "    It 'begruesst mit Namen' {", "        Get-Greeting -Name 'Welt' | Should -Be 'Hallo Welt'", '    }', '}']);
  return `${name}/${name}.psd1`;
}

// ---- Test-Explorer: Projekt+Version > Datei > Test ----
async function refresh() {
  const roots = [];
  for (const folder of configured()) {
    let config;
    try { config = S.readConfig(folder.uri.fsPath); } catch (e) {
      const bad = controller.createTestItem(`!${folder.uri}`, folder.name, folder.uri);
      bad.error = e.message;
      roots.push(bad);
      continue;
    }
    const files = (await vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/*.[Tt]ests.ps1'), '**/{node_modules,.git}/**')).sort((a, b) => (a.fsPath < b.fsPath ? -1 : 1));
    for (const edition of config.editions) {
      const id = `${edition}|${folder.uri}`;
      const root = controller.items.get(id) || controller.createTestItem(id, S.EDITIONS[edition] + (configured().length > 1 ? ` (${folder.name})` : ''));
      root.children.replace(files.map(u => root.children.get(u.toString()) || controller.createTestItem(u.toString(), path.relative(folder.uri.fsPath, u.fsPath), u)));
      roots.push(root);
    }
  }
  controller.items.replace(roots);
  if (configured().length) status.show(); else status.hide();
}

const samePath = p => (S.WIN ? path.normalize(p).toLowerCase() : path.normalize(p));

async function runHandler(request, token) {
  await vscode.workspace.saveAll(false);
  const groups = new Map(); // Wurzel -> Dateien; einzelne Tests laufen mit ihrer ganzen Datei
  const excluded = new Set(request.exclude || []);
  const include = item => {
    if (excluded.has(item)) return;
    if (!item.parent) return item.children.forEach(include);
    while (item.parent.parent) item = item.parent;
    if (!groups.has(item.parent)) groups.set(item.parent, new Set());
    groups.get(item.parent).add(item);
  };
  if (request.include) request.include.forEach(include); else controller.items.forEach(include);

  const run = controller.createTestRun(request);
  const abort = new AbortController();
  token.onCancellationRequested(() => abort.abort());
  const print = t => run.appendOutput(t.replace(/\r?\n/g, '\r\n'));
  groups.forEach(files => files.forEach(f => run.enqueued(f)));
  for (const [root, files] of groups) {
    const cut = root.id.indexOf('|');
    const edition = root.id.slice(0, cut);
    const project = vscode.Uri.parse(root.id.slice(cut + 1)).fsPath;
    if (abort.signal.aborted) { files.forEach(f => run.skipped(f)); continue; }
    print(`\n=== ${root.label} in frischem Space ===\n`);
    files.forEach(f => run.started(f));
    try {
      const config = S.readConfig(project);
      const r = await S.runTests({
        project, config, exe: await executable(edition, config), gallery: setting('galleryUrl'),
        tests: [...files].map(f => f.uri.fsPath), onOutput: print, signal: abort.signal,
      });
      if (r.aborted) { files.forEach(f => run.skipped(f)); continue; }
      if (r.error) throw new Error(r.error);
      report(run, files, r);
    } catch (e) {
      print(`${e.message}\n`);
      files.forEach(f => run.errored(f, new vscode.TestMessage(e.message)));
    }
  }
  run.end();
}

function report(run, files, r) {
  for (const f of files) {
    const mine = r.tests.filter(t => samePath(t.file) === samePath(f.uri.fsPath));
    const seen = new Map();
    const items = mine.map(t => {
      const n = (seen.get(t.name) || 0) + 1;
      seen.set(t.name, n);
      const item = controller.createTestItem(`${f.id}|${t.name}|${n}`, t.name, f.uri);
      item.range = new vscode.Range(Math.max(0, t.line - 1), 0, Math.max(0, t.line - 1), 0);
      return item;
    });
    f.children.replace(items);
    mine.forEach((t, i) => {
      if (t.result === 'Passed') run.passed(items[i], t.duration);
      else if (t.result === 'Failed') {
        const m = new vscode.TestMessage(t.message || 'Fehlgeschlagen');
        m.location = new vscode.Location(f.uri, items[i].range);
        run.failed(items[i], m, t.duration);
      } else run.skipped(items[i]);
    });
    const broken = r.files.find(x => samePath(x.file) === samePath(f.uri.fsPath));
    if (broken) run.errored(f, new vscode.TestMessage(broken.message));
    else if (!mine.length) run.skipped(f);
    else if (mine.some(t => t.result === 'Failed')) run.failed(f, []);
    else run.passed(f);
  }
}

async function testAll() {
  if (!configured().length) return openTerminal('7');
  await refresh();
  vscode.commands.executeCommand('workbench.panel.testResults.view.focus').then(undefined, () => {});
  const c = new vscode.CancellationTokenSource();
  await runHandler(new vscode.TestRunRequest(), c.token);
}

async function menu() {
  const p = await vscode.window.showQuickPick([
    { label: '$(terminal-powershell) Neuer Space: PowerShell 7', c: 'terminal7' },
    { label: '$(terminal-powershell) Neuer Space: Windows PowerShell 5.1', c: 'terminal51' },
    { label: '$(refresh) Aktuellen Space verwerfen und leer neu starten', c: 'renew' },
    { label: '$(beaker) Alle Tests in frischen Spaces ausführen', c: 'test' },
  ], { placeHolder: 'PS Space' });
  if (p) await vscode.commands.executeCommand(`psSpace.${p.c}`);
}

function activate(context) {
  controller = vscode.tests.createTestController('psSpace', 'PS Space');
  status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left);
  status.text = '$(terminal-powershell) PS Space';
  status.command = 'psSpace.menu';
  context.subscriptions.push(controller, status);
  controller.createRunProfile('In frischem Space ausführen', vscode.TestRunProfileKind.Run, runHandler, true);
  controller.refreshHandler = refresh;

  const cmds = { menu, init, renew, test: testAll, terminal51: () => openTerminal('5.1'), terminal7: () => openTerminal('7') };
  for (const [k, f] of Object.entries(cmds)) {
    context.subscriptions.push(vscode.commands.registerCommand(`psSpace.${k}`, async () => {
      try { return await f(); } catch (e) { vscode.window.showErrorMessage(`PS Space: ${e.message}`); }
    }));
  }
  context.subscriptions.push(vscode.window.onDidCloseTerminal(t => {
    const s = terminals.get(t);
    if (s) { terminals.delete(t); S.removeSpace(s.dir); }
  }));
  const update = () => refresh().catch(e => console.error('PS Space', e));
  for (const g of ['**/*.[Tt]ests.ps1', `**/${S.CONFIG}`]) {
    const w = vscode.workspace.createFileSystemWatcher(g);
    w.onDidCreate(update); w.onDidDelete(update);
    if (g.endsWith(S.CONFIG)) w.onDidChange(update);
    context.subscriptions.push(w);
  }
  context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(update));
  S.cleanLeftovers().catch(() => {});
  update();
  return { controller, terminals, runHandler, refresh, scaffold }; // für Tests
}

module.exports = { activate, deactivate() {} };

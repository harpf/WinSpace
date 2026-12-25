'use strict';
// Läuft in einem echten VS Code: code --extensionDevelopmentPath=. --extensionTestsPath=./test/run.js <projekt>
// PSSPACE_TEST_PWSH: Pfad zu pwsh, PSSPACE_TEST_PKGS: Ordner mit <Name>.nupkg
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const vscode = require('vscode');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(f, what, ms = 60000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const v = await f(); if (v) return v; }
  throw new Error(`Zeit abgelaufen: ${what}`);
}

exports.run = async () => {
  const log = [];
  const step = m => { log.push(m); fs.writeFileSync(process.env.PSSPACE_TEST_LOG, log.join('\n') + '\n'); };
  const requests = [];
  const server = http.createServer((q, r) => {
    requests.push(q.url);
    const f = path.join(process.env.PSSPACE_TEST_PKGS, `${q.url.split('/')[2]}.nupkg`);
    if (!fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
    r.end(fs.readFileSync(f));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const cfg = vscode.workspace.getConfiguration('psSpace');
    const G = vscode.ConfigurationTarget.Global;
    await cfg.update('galleryUrl', `http://127.0.0.1:${server.address().port}`, G);
    await cfg.update('pwshPath', process.env.PSSPACE_TEST_PWSH, G);
    await cfg.update('windowsPowerShellPath', process.env.PSSPACE_TEST_PWSH, G);
    const project = vscode.workspace.workspaceFolders[0].uri.fsPath;
    const spaces = path.join(process.env.PSSPACE_HOME, 'spaces');

    const ext = vscode.extensions.getExtension('local.ps-space');
    const api = await ext.activate();
    await until(() => !fs.existsSync(path.join(spaces, '99999999-deadbeef')), 'Reste aufräumen');
    step('ok Reste abgestürzter Sitzungen werden entfernt');

    await api.refresh();
    assert.strictEqual(api.controller.items.size, 2);
    const results = [];
    const origCreate = api.controller.createTestRun.bind(api.controller);
    api.controller.createTestRun = q => {
      const run = origCreate(q);
      return new Proxy(run, { get: (t, k) => (...a) => {
        if (['passed', 'failed', 'errored', 'skipped'].includes(k)) results.push([k, a[0].label, a[1] && a[1].message]);
        if (k === 'appendOutput') fs.appendFileSync(process.env.PSSPACE_TEST_LOG + '.out', a[0]);
        return t[k](...a);
      } });
    };
    for (let i = 0; i < 2; i++) {
      results.length = 0; requests.length = 0;
      await vscode.commands.executeCommand('psSpace.test');
      const count = k => results.filter(r => r[0] === k && r[1].includes('.') && !r[1].endsWith('.ps1')).length;
      assert.deepStrictEqual([count('passed'), count('failed'), count('skipped')], [12, 2, 2], JSON.stringify(results, null, 1));
      assert.strictEqual(results.filter(r => r[0] === 'errored').length, 2, JSON.stringify(results));
      // je Version: Pester, Dep und Dep.Sub, jedes Mal neu geladen
      assert.deepStrictEqual([...requests].sort(), ['/package/Dep.Sub/2.0.0', '/package/Dep/1.0.0', '/package/Pester/5.7.1'].flatMap(x => [x, x]).sort());
      assert.deepStrictEqual(fs.readdirSync(spaces), []);
      step(`ok Testlauf ${i + 1}: Ergebnisse stimmen, alles neu geladen, Spaces gelöscht`);
    }

    // Terminal
    await vscode.commands.executeCommand('psSpace.terminal7');
    const [t1] = api.terminals.keys();
    const s1 = api.terminals.get(t1).dir;
    await sleep(8000); // Eingaben während des Starts verschluckt PSReadLine
    const out = path.join(project, 'out.txt');
    const ask = async (t, cmd) => {
      fs.rmSync(out, { force: true });
      t.sendText(`& { ${cmd} } | Out-File -Encoding utf8 '${out}.tmp'; Move-Item -Force '${out}.tmp' '${out}'`);
      await until(() => fs.existsSync(out), cmd);
      return fs.readFileSync(out, 'utf8').replace(/^\uFEFF/, '').trim();
    };
    assert.strictEqual(await ask(t1, 'Get-Value'), 'v1');
    assert.strictEqual(await ask(t1, '"$env:LEAK|$HOME"'), `|${path.join(s1, 'Home')}`);
    assert.match(await ask(t1, 'try { Install-Module X } catch { "$_" }'), /Install-SpaceModule/);
    assert.strictEqual(await ask(t1, 'Install-SpaceModule Extra 3.0.0 6>$null; (Get-Module Extra -ListAvailable).Version.ToString()'), '3.0.0');
    step('ok Terminal: Modul geladen, Host unsichtbar, Install-SpaceModule funktioniert');

    fs.writeFileSync(path.join(project, 'Demo', 'Demo.psm1'), "function Get-Value { 'v2' }\n");
    await vscode.commands.executeCommand('psSpace.renew');
    await until(() => !fs.existsSync(s1), 'alter Space gelöscht');
    const [t2] = api.terminals.keys();
    assert.notStrictEqual(api.terminals.get(t2).dir, s1);
    await sleep(8000);
    assert.strictEqual(await ask(t2, '"$(Get-Value)|$(Get-Module Extra -ListAvailable)"'), 'v2|');
    step('ok Neustart: neuer Code, nachinstalliertes Modul ist weg');
    t2.dispose();
    await until(() => !fs.readdirSync(spaces).length, 'Space nach Schließen gelöscht');
    step('ok Schließen löscht den Space');

    // Abbruch
    const c = new vscode.CancellationTokenSource();
    const p = api.runHandler(new vscode.TestRunRequest(), c.token);
    await sleep(1500); c.cancel(); await p;
    assert.deepStrictEqual(fs.readdirSync(spaces), []);
    step('ok Abbruch räumt auf');

    // neues Modul
    const nu = path.join(path.dirname(project), 'neu');
    fs.mkdirSync(nu);
    const m = api.scaffold(nu, 'Neu.Modul');
    const S = require('../space');
    fs.writeFileSync(path.join(nu, 'psspace.json'), JSON.stringify({ module: m }));
    const r = await S.runTests({ project: nu, config: S.readConfig(nu), exe: process.env.PSSPACE_TEST_PWSH, gallery: cfg.inspect('galleryUrl') && vscode.workspace.getConfiguration('psSpace').get('galleryUrl'), tests: [path.join(nu, 'tests', 'Neu.Modul.Tests.ps1')], onOutput: () => {} });
    assert.deepStrictEqual(r.tests.map(x => x.result), ['Passed'], JSON.stringify(r));
    step('ok Vorlage für neues Modul besteht ihren Test');
    step('ALLES OK');
  } catch (e) { step(`FEHLER ${e.stack}`); throw e; } finally { server.close(); }
};

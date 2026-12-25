'use strict';
// A custom module is installed on the computer as v1. The space must only see v2, and the computer must keep v1.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const S = require('../space');

const manifest = v => `@{ RootModule = 'WsCustom.psm1'; ModuleVersion = '${v}'; GUID = '5b0c1d53-6a0e-4a53-9d43-0c7f0c1f2a77'; FunctionsToExport = @('Get-WsCustom') }`;
const write = (dir, v) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'WsCustom.psd1'), manifest(v));
  fs.writeFileSync(path.join(dir, 'WsCustom.psm1'), `function Get-WsCustom { 'v${v}' }\n`);
};
const host = (exe, command) => execFileSync(exe, ['-NoProfile', '-Command', command], { env: S.hostEnv(), encoding: 'utf8' }).trim();

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wsc-'));
  const docs = host(S.windowsPowerShell(), "[Environment]::GetFolderPath('MyDocuments')");
  for (const base of [docs, process.env.ProgramFiles]) for (const e of ['WindowsPowerShell', 'PowerShell']) write(path.join(base, e, 'Modules', 'WsCustom', '1.0.0'), '1.0.0');

  const pkg = path.join(tmp, 'pkg');
  write(pkg, '2.0.0');
  fs.writeFileSync(path.join(pkg, 'WsCustom.nuspec'), '<package><metadata><id>WsCustom</id><version>2.0.0</version></metadata></package>');
  host(S.windowsPowerShell(), `Compress-Archive -Path '${pkg}\\*' -DestinationPath '${tmp}\\p.zip'`);

  const project = path.join(tmp, 'project');
  fs.mkdirSync(path.join(project, 'App'), { recursive: true });
  fs.writeFileSync(path.join(project, 'App', 'App.psm1'), "function Get-App { Get-WsCustom }\n");
  fs.writeFileSync(path.join(project, 'psspace.json'), JSON.stringify({ module: 'App/App.psm1', dependencies: { Pester: '5.7.1', WsCustom: '2.0.0' } }));
  const test = path.join(project, 'Conflict.Tests.ps1');
  fs.writeFileSync(test, `Describe 'conflict' {
  It 'finds only v2' { @(Get-Module -ListAvailable WsCustom).Version -join ',' | Should -Be '2.0.0' }
  It 'loads v2 by itself' { Get-WsCustom | Should -Be 'v2.0.0' }
  It 'gives v2 to the module of the project' { Import-Module App; Get-App | Should -Be 'v2.0.0' }
  It 'cannot load v1' { { Import-Module WsCustom -RequiredVersion 1.0.0 -ErrorAction Stop } | Should -Throw }
  It 'has loaded exactly one version from the space' { $m = @(Get-Module WsCustom); $m.Count | Should -Be 1; $m[0].ModuleBase | Should -BeLike "$env:PSSPACE*" }
}`);

  const server = http.createServer((q, r) => {
    if (q.url.startsWith('/package/WsCustom')) return r.end(fs.readFileSync(path.join(tmp, 'p.zip')));
    r.writeHead(302, { location: 'https://www.powershellgallery.com/api/v2' + q.url }); r.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const config = S.readConfig(project);
  for (const edition of ['5.1', '7']) {
    const exe = edition === '7' ? await S.ensurePwsh('7.6.11') : S.windowsPowerShell();
    const before = host(exe, 'Get-WsCustom');
    const r = await S.runTests({ project, config, exe, gallery: `http://127.0.0.1:${server.address().port}`, tests: [test], onOutput: t => process.stdout.write(t) });
    const after = host(exe, 'Get-WsCustom');
    assert.strictEqual(r.error, null);
    assert.deepStrictEqual(r.tests.map(t => t.result), Array(5).fill('Passed'), JSON.stringify(r.tests));
    assert.deepStrictEqual([before, after], ['v1.0.0', 'v1.0.0']);
    console.log(`::notice title=Conflict ${process.argv[2]} ${edition}::computer before ${before}, space v2.0.0 (5 checks passed), computer after ${after}`);
  }
  server.close();
})().catch(e => { console.log('::error title=Conflict::' + String(e.stack).replace(/%/g, '%25').replace(/\r?\n/g, '%0A').slice(0, 3000)); process.exit(1); });

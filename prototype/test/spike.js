'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const S = require('../space');
(async () => {
  const docs = spawnSync(S.windowsPowerShell(), ['-NoProfile', '-Command', "[Environment]::GetFolderPath('MyDocuments')"], { env: S.hostEnv(), encoding: 'utf8' }).stdout.trim();
  for (const base of [docs, process.env.ProgramFiles]) for (const e of ['WindowsPowerShell', 'PowerShell']) {
    const d = path.join(base, e, 'Modules', 'WsDecoy'); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'WsDecoy.psm1'), "function Get-WsDecoy { 'decoy' }\n");
  }
  const project = path.join(__dirname, 'sample');
  const config = S.readConfig(project);
  for (const ed of ['5.1', '7']) {
    config.env = { EXPECT_MAJOR: ed[0] };
    const exe = ed === '7' ? await S.ensurePwsh(config.powershell7) : S.windowsPowerShell();
    const seen = spawnSync(exe, ['-NoProfile', '-Command', "'[' + (Get-WsDecoy) + ']'"], { env: S.hostEnv(), encoding: 'utf8' }).stdout.trim();
    for (const mode of ['all', 'list']) {
      const s = await S.createSpace({ project, config, exe, gallery: 'https://www.powershellgallery.com/api/v2', mode: 'test', tests: [path.join(project, 'tests')] });
      spawnSync(exe, s.args, { env: s.env, cwd: project });
      fs.rmSync(path.join(s.dir, 'ModuleAnalysisCache'), { force: true, recursive: true });
      const r = spawnSync(exe, ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', path.join(__dirname, 'Spike-Modules.ps1'), '-Mode', mode, '-Space', s.dir], { env: s.env, encoding: 'utf8' });
      const line = (r.stdout.match(/SPIKE .*/) || [r.stdout + r.stderr])[0].trim();
      const err = r.stderr.trim().slice(0, 600);
      const sysBefore = fs.readdirSync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules\\Dism').length;
      const removed = await S.removeSpace(s.dir);
      const sysAfter = fs.readdirSync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules\\Dism').length;
      console.log(`::notice title=Spike ${process.argv[2]}::host sees decoy ${seen} | removed=${removed} dism ${sysBefore}/${sysAfter} | ${line} ${err}`.replace(/\r?\n/g, '%0A'));
    }
  }
})().catch(e => { console.log('::error::' + String(e.stack).replace(/\r?\n/g, '%0A')); process.exit(1); });

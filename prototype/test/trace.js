'use strict';
// Runs Trace-Start.ps1 with and without loading the two core modules first.
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const S = require('../space');
(async () => {
  const project = path.join(__dirname, 'sample');
  const config = S.readConfig(project);
  config.env = { EXPECT_MAJOR: '5' };
  const exe = S.windowsPowerShell();
  const gallery = 'https://www.powershellgallery.com/api/v2';
  for (const pre of [false, true, false, true]) {
    const s = await S.createSpace({ project, config, exe, gallery, mode: 'test', tests: [path.join(project, 'tests')] });
    // One regular run fills the space with Pester, then the cache is emptied again
    spawnSync(exe, s.args, { env: s.env, cwd: project });
    fs.rmSync(path.join(s.dir, 'ModuleAnalysisCache'), { force: true, recursive: true });
    const env = { ...s.env, PSModulePath: [path.join(s.dir, 'Modules'), path.join(path.dirname(exe), 'Modules')].join(';') };
    const r = spawnSync(exe, ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', path.join(__dirname, 'Trace-Start.ps1'),
      '-Pester', path.join(s.dir, 'Modules', 'Pester', 'Pester.psd1'), ...(pre ? ['-PreImport'] : [])], { env, encoding: 'utf8' });
    const line = (r.stdout.match(/TRACE .*/) || [r.stdout + r.stderr])[0].trim().replace(/\r?\n/g, '%0A');
    console.log(`::notice title=Trace ${process.argv[2]} preimport=${pre}::${line}`);
    await S.removeSpace(s.dir);
  }
})().catch(e => { console.error(e); process.exit(1); });

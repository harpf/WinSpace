'use strict';
// Measures the start times needed for work package 0.3. Usage: node measure.js <label>
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const S = require('../space');

const ms = async f => { const t = performance.now(); const value = await f(); return { value, ms: Math.round(performance.now() - t) }; };
const run = (exe, args, opt) => spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, env: S.hostEnv(), ...opt });

(async () => {
  const project = path.join(__dirname, 'sample');
  const tests = [path.join(project, 'tests', 'Sample.Tests.ps1')];
  const gallery = 'https://www.powershellgallery.com/api/v2';
  const config = S.readConfig(project);
  const v = config.powershell7;
  const out = { label: process.argv[2] || os.hostname(), cpus: os.cpus().length, pwsh: v };

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
  const a = run(S.windowsPowerShell(), ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', path.join(__dirname, 'Measure-Archive.ps1'),
    '-Url', `https://github.com/PowerShell/PowerShell/releases/download/v${v}/PowerShell-${v}-win-x64.zip`, '-Folder', folder]);
  if (a.status !== 0) throw new Error(`Measure-Archive: ${a.stderr || a.stdout}`);
  out.archive = JSON.parse(a.stdout.trim().split(/\r?\n/).pop());
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });

  // Also proves that the download works when the parent is PowerShell 7
  fs.rmSync(path.join(S.home(), 'runtimes'), { recursive: true, force: true, maxRetries: 5 });
  out.runtimeCold = (await ms(() => S.ensurePwsh(v))).ms;

  for (const edition of ['5.1', '7']) {
    const exe = edition === '7' ? await S.ensurePwsh(v) : S.windowsPowerShell();
    config.env = { EXPECT_MAJOR: edition[0] };
    const r = { emptyProcess: [], create: [], process: [], remove: [], total: [] };
    for (let i = 0; i < 4; i++) {
      r.emptyProcess.push((await ms(() => run(exe, ['-NoProfile', '-Command', 'exit']))).ms);
      const c = await ms(() => S.createSpace({ project, config, exe, gallery, mode: 'test', tests }));
      const s = c.value;
      const p = await ms(() => run(exe, s.args, { env: s.env, cwd: project }));
      if (p.value.status !== 0) throw new Error(`${edition}: ${p.value.stdout}\n${p.value.stderr}`);
      const d = await ms(() => S.removeSpace(s.dir));
      r.create.push(c.ms); r.process.push(p.ms); r.remove.push(d.ms); r.total.push(c.ms + p.ms + d.ms);
    }
    out[edition] = r;
  }
  fs.writeFileSync('measure.json', JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  console.log(`::notice title=Measurements ${out.label}::${JSON.stringify(out)}`);
})().catch(e => { console.log(`::error title=Measurements::${String(e.stack).replace(/%/g, '%25').replace(/\r?\n/g, '%0A').slice(0, 3000)}`); process.exit(1); });

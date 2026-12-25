'use strict';
// Prüft Spaces ohne VS Code, unter Windows mit echtem 5.1 und 7 und der echten PowerShell Gallery.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const S = require('../space');

(async () => {
  const project = path.join(__dirname, 'sample');
  const tests = [path.join(project, 'tests', 'Sample.Tests.ps1')];
  const gallery = process.env.PSSPACE_GALLERY || 'https://www.powershellgallery.com/api/v2';
  const own = process.env.PSSPACE_TEST_PWSH;
  for (const edition of own ? ['7'] : ['5.1', '7', '5.1', '7']) {
    const config = S.readConfig(project);
    config.env = { EXPECT_MAJOR: edition[0] };
    const exe = own || (edition === '7' ? await S.ensurePwsh(config.powershell7) : S.windowsPowerShell());
    console.log(`\n=== ${S.EDITIONS[edition]}: ${exe}`);
    const r = await S.runTests({ project, config, exe, gallery, tests, onOutput: t => process.stdout.write(t) });
    assert.strictEqual(r.error, null);
    assert.deepStrictEqual(r.tests.map(t => t.result), ['Passed', 'Passed', 'Passed']);
    assert.deepStrictEqual(fs.readdirSync(path.join(S.home(), 'spaces')), [], 'Space wurde nicht gelöscht');
  }
  console.log('\nALLES OK');
})().catch(e => { console.error(e); process.exit(1); });

'use strict';
// Erzeugt und löscht Spaces. Kennt VS Code nicht und ist dadurch einzeln testbar.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const WIN = process.platform === 'win32';
const CONFIG = 'psspace.json';
const DEFAULT_PESTER = '5.7.1';
const EDITIONS = { '5.1': 'Windows PowerShell 5.1', '7': 'PowerShell 7' };

/** Kurzer Pfad, weil Windows PowerShell 5.1 an 260 Zeichen scheitert. */
function home() {
  return process.env.PSSPACE_HOME ||
    (WIN ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'psspace') : path.join(os.homedir(), '.psspace'));
}

function readConfig(project) {
  const text = fs.readFileSync(path.join(project, CONFIG), 'utf8').replace(/^\uFEFF/, '');
  let c;
  try { c = JSON.parse(text); } catch (e) { throw new Error(`${CONFIG} ist kein gültiges JSON: ${e.message}`); }
  c = { editions: ['5.1', '7'], powershell7: '', dependencies: {}, env: {}, path: [], ...c };
  if (typeof c.module !== 'string' || !/\.psd1$|\.psm1$/i.test(c.module)) throw new Error(`${CONFIG}: "module" muss auf eine .psd1 oder .psm1 zeigen.`);
  if (!fs.existsSync(path.resolve(project, c.module))) throw new Error(`${CONFIG}: ${c.module} gibt es nicht.`);
  if (!Array.isArray(c.editions) || !c.editions.length || c.editions.some(e => !EDITIONS[e])) throw new Error(`${CONFIG}: "editions" darf nur "5.1" und "7" enthalten.`);
  if (c.powershell7 && !/^7\.\d+\.\d+$/.test(c.powershell7)) throw new Error(`${CONFIG}: "powershell7" braucht eine genaue Version wie 7.6.11.`);
  for (const [n, v] of Object.entries(c.dependencies)) {
    if (!/^[A-Za-z0-9][\w.-]*$/.test(n) || !/^(latest|\d+(\.\d+){1,3}(-[\w.]+)?)$/.test(v)) throw new Error(`${CONFIG}: ungültige Abhängigkeit "${n}": "${v}".`);
  }
  return c;
}

// Nur diese Variablen kommen vom PC. Alles andere (auch PSModulePath) bleibt draußen.
const KEEP = ['SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'OS', 'ProgramData', 'ALLUSERSPROFILE', 'PUBLIC',
  'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles', 'CommonProgramFiles(x86)', 'CommonProgramW6432',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'PROCESSOR_LEVEL', 'PROCESSOR_REVISION',
  'COMPUTERNAME', 'USERNAME', 'USERDOMAIN', 'SESSIONNAME', 'LOGONSERVER', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'LANG'];

function buildEnv(space, project, config, exe) {
  const env = {};
  const keep = new Set(KEEP.map(k => k.toUpperCase()));
  for (const [k, v] of Object.entries(process.env)) if (keep.has(k.toUpperCase())) env[k] = v;
  const dir = n => path.join(space, n);
  const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const system = WIN
    ? [sys, path.dirname(sys), path.join(sys, 'Wbem'), path.join(sys, 'WindowsPowerShell', 'v1.0')]
    : ['/usr/bin', '/bin'];
  const extra = config.path.map(p => path.resolve(project, p));
  Object.assign(env, {
    PATH: [...extra, path.dirname(exe), ...system].join(path.delimiter),
    HOME: dir('Home'), USERPROFILE: dir('Home'),
    APPDATA: path.join(dir('Home'), 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(dir('Home'), 'AppData', 'Local'),
    TEMP: dir('Temp'), TMP: dir('Temp'), TMPDIR: dir('Temp'),
    PSModuleAnalysisCachePath: path.join(space, 'ModuleAnalysisCache'),
    PSDisableModuleAnalysisCacheCleanup: '1',
    POWERSHELL_TELEMETRY_OPTOUT: '1', POWERSHELL_UPDATECHECK: 'Off',
    PSSPACE: space, PSSPACE_PROJECT: project,
  });
  if (WIN) {
    const { root } = path.parse(env.USERPROFILE);
    env.HOMEDRIVE = root.replace(/\\$/, '');
    env.HOMEPATH = env.USERPROFILE.slice(env.HOMEDRIVE.length);
  }
  return Object.assign(env, config.env);
}

/** Legt einen neuen, leeren Space an und kopiert das Modul hinein. */
async function createSpace({ project, config, exe, gallery, mode, tests = [] }) {
  const spaces = path.join(home(), 'spaces');
  // Die Prozess-ID im Namen zeigt später, ob der Besitzer noch lebt.
  const space = path.join(spaces, `${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  await fs.promises.mkdir(spaces, { recursive: true });
  await fs.promises.mkdir(space); // ohne recursive: scheitert, falls es den Ordner schon gibt
  try {
    for (const d of ['Modules', 'Temp', path.join('Home', 'AppData', 'Roaming'), path.join('Home', 'AppData', 'Local')]) {
      await fs.promises.mkdir(path.join(space, d), { recursive: true });
    }
    const source = path.resolve(project, config.module);
    const name = path.basename(source).replace(/\.ps[dm]1$/i, '');
    const target = path.join(space, 'Modules', name);
    const skip = new Set(['.git', '.vs', '.vscode', 'node_modules']);
    await fs.promises.cp(path.dirname(source), target, {
      recursive: true, filter: s => !skip.has(path.basename(s).toLowerCase()) || s === path.dirname(source),
    });
    const deps = { ...config.dependencies };
    if (mode === 'test' && !Object.keys(deps).some(k => k.toLowerCase() === 'pester')) deps.Pester = DEFAULT_PESTER;
    const request = path.join(space, 'request.json');
    const result = path.join(space, 'result.json');
    await fs.promises.writeFile(request, JSON.stringify({
      space, mode, tests, result, gallery, module: path.join(target, path.basename(source)),
      dependencies: Object.entries(deps).map(([n, v]) => ({ name: n, version: v })),
    }));
    return {
      dir: space, result, env: buildEnv(space, project, config, exe),
      args: ['-NoLogo', '-NoProfile', ...(WIN ? ['-ExecutionPolicy', 'RemoteSigned'] : []),
        ...(mode === 'test' ? ['-NonInteractive'] : ['-NoExit']),
        '-File', path.join(__dirname, 'scripts', 'Space.ps1'), '-Request', request],
    };
  } catch (e) {
    await removeSpace(space);
    throw e;
  }
}

/** fs.rm folgt keinen Links, gelöscht wird also nur im Space selbst. */
async function removeSpace(dir) {
  try { await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); return true; } catch { return false; }
}

/** Entfernt Spaces, deren VS-Code-Prozess nicht mehr läuft (Absturz, Neustart). */
async function cleanLeftovers() {
  const spaces = path.join(home(), 'spaces');
  let names = [];
  try { names = await fs.promises.readdir(spaces); } catch { return; }
  for (const n of names) {
    const m = /^(\d+)-[0-9a-f]{8}$/.exec(n);
    if (!m) continue;
    try { process.kill(Number(m[1]), 0); } catch (e) { if (e.code === 'ESRCH') await removeSpace(path.join(spaces, n)); }
  }
}

function killTree(child) {
  if (WIN) spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => child.kill());
  else child.kill('SIGKILL');
}

function runProcess(exe, args, { env, cwd, onOutput = () => {}, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return resolve(null);
    const child = spawn(exe, args, { env, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const stop = () => killTree(child);
    if (signal) signal.addEventListener('abort', stop);
    for (const s of [child.stdout, child.stderr]) { s.setEncoding('utf8'); s.on('data', onOutput); }
    child.on('error', reject);
    child.on('close', code => { if (signal) signal.removeEventListener('abort', stop); resolve(code); });
  });
}

/** Führt Testdateien in einem frischen Space aus und löscht ihn danach. */
async function runTests({ project, config, exe, gallery, tests, onOutput, signal }) {
  const s = await createSpace({ project, config, exe, gallery, tests, mode: 'test' });
  try {
    const code = await runProcess(exe, s.args, { env: s.env, cwd: project, onOutput, signal });
    if (signal && signal.aborted) return { error: 'Abgebrochen', tests: [], files: [], aborted: true };
    let r;
    try { r = JSON.parse(await fs.promises.readFile(s.result, 'utf8')); } catch { throw new Error(`PowerShell endete ohne Ergebnis (Exit-Code ${code}).`); }
    return { error: r.error, tests: r.tests || [], files: r.files || [] };
  } finally { await removeSpace(s.dir); }
}

function windowsPowerShell() {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/** Host-Umgebung ohne PSModulePath: Aus PowerShell 7 geerbt, findet 5.1 seine eigenen Befehle nicht mehr. */
function hostEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PSMODULEPATH'));
}

const pending = new Map();
/** Liefert pwsh.exe in der gewünschten Version und lädt sie beim ersten Mal. */
function ensurePwsh(version, bootstrap = windowsPowerShell()) {
  const dir = path.join(home(), 'runtimes', `pwsh-${version}`);
  const exe = path.join(dir, 'pwsh.exe');
  if (fs.existsSync(exe)) return Promise.resolve(exe);
  if (!pending.has(version)) {
    pending.set(version, (async () => {
      await fs.promises.mkdir(path.dirname(dir), { recursive: true });
      let log = '';
      const code = await runProcess(bootstrap, ['-NoLogo', '-NoProfile', '-NonInteractive', ...(WIN ? ['-ExecutionPolicy', 'RemoteSigned'] : []),
        '-File', path.join(__dirname, 'scripts', 'Get-Runtime.ps1'), '-Version', version, '-Target', dir,
        '-Platform', process.arch === 'arm64' ? 'win-arm64' : 'win-x64'], { env: hostEnv(), onOutput: t => { log += t; } });
      if (code !== 0 || !fs.existsSync(exe)) throw new Error(`PowerShell ${version} konnte nicht geladen werden: ${log.trim()}`);
      return exe;
    })().finally(() => pending.delete(version)));
  }
  return pending.get(version);
}

module.exports = { CONFIG, DEFAULT_PESTER, EDITIONS, WIN, home, readConfig, createSpace, removeSpace, cleanLeftovers, runTests, windowsPowerShell, ensurePwsh, hostEnv };

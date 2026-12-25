import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildEnvironment, type EnvironmentInput } from "../../src/core/environment.ts";

const S = "C:\\Users\\me\\AppData\\Local\\winspace\\spaces\\1-0a1b2c3d";
const paths = { root: S, tools: `${S}\\tools`, modules: `${S}\\modules`, home: `${S}\\home`, temp: `${S}\\temp`, cache: `${S}\\cache`, project: `${S}\\project` };
const build = (input: Partial<EnvironmentInput> = {}) => buildEnvironment({
  host: { SystemRoot: "C:\\Windows" }, paths, project: "D:\\my project", tools: [], configured: {}, platform: "win32", ...input,
});

describe("environment of a space", () => {
  it("takes nothing from the computer except the fixed list", () => {
    const env = build({
      host: {
        SystemRoot: "C:\\Windows", ComSpec: "C:\\Windows\\cmd.exe", "ProgramFiles(x86)": "C:\\Program Files (x86)", https_proxy: "http://proxy:1",
        Path: "C:\\Users\\me\\bin", PSModulePath: "C:\\Users\\me\\Documents", NODE_OPTIONS: "--inspect", PYTHONPATH: "x", MY_TOKEN: "secret", VSCODE_PID: "1",
        USERPROFILE: "C:\\Users\\me", APPDATA: "C:\\Users\\me\\AppData\\Roaming", TEMP: "C:\\Temp", GIT_DIR: "x", "=C:": "C:\\x",
      },
    });
    assert.equal(env.ComSpec, "C:\\Windows\\cmd.exe");
    assert.equal(env.https_proxy, "http://proxy:1");
    assert.equal(env["ProgramFiles(x86)"], "C:\\Program Files (x86)");
    assert.equal(env.PSModulePath, `${S}\\modules;C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\.\\Modules`);
    assert.deepEqual(Object.keys(env).filter((k) => /^(node_options|pythonpath|my_token|vscode_pid|git_dir|=c:)$/i.test(k)), []);
    const outside = Object.entries(env).filter(([, v]) => v.includes("C:\\Users\\me") && !v.includes(S));
    assert.deepEqual(outside, []);
  });
  it("redirects the user folders", () => {
    const env = build();
    assert.deepEqual([env.USERPROFILE, env.HOMEDRIVE, env.HOMEPATH], [paths.home, "C:", paths.home.slice(2)]);
    assert.equal(env.LOCALAPPDATA, `${S}\\home\\AppData\\Local`);
    assert.deepEqual([env.TEMP, env.TMP], [paths.temp, paths.temp]);
  });
  it("orders PATH: project, tools, Windows", () => {
    const env = build({ tools: [{ path: [`${S}\\tools\\node`], variables: { X: "1" } }, { path: [`${S}\\tools\\git\\cmd`], variables: {} }] });
    assert.deepEqual(env.PATH?.split(";"), [
      "D:\\my project\\.venv\\Scripts", "D:\\my project\\node_modules\\.bin", `${S}\\tools\\node`, `${S}\\tools\\git\\cmd`,
      "C:\\Windows\\System32", "C:\\Windows", "C:\\Windows\\System32\\Wbem", "C:\\Windows\\System32\\WindowsPowerShell\\v1.0", "C:\\Windows\\System32\\OpenSSH",
    ]);
    assert.equal(env.X, "1");
  });
  it("lets winspace.yaml win and replaces placeholders", () => {
    const env = build({ configured: { path: "X:\\only", DATA: "${space}\\data;${project}", MONEY: "$5 $& $$" } });
    assert.deepEqual(Object.keys(env).filter((k) => k.toUpperCase() === "PATH"), ["path"]);
    assert.equal(env.DATA, `${S}\\data;D:\\my project`);
    assert.equal(env.MONEY, "$5 $& $$");
  });
});

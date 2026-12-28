# Open manual tests

Everything that the automatic tests cannot check, in one list. They run on Windows Server 2022 and 2025 only, without Defender's
real-time protection, without a real SSH connection and without a company network.

**How to use it**

- Use a test machine. Take the newest builds from the last successful run of
  [CI](https://github.com/harpf/WinSpace/actions/workflows/ci.yml) on `main`: `winspace-vsix` and `winspace-cli`.
- Start with part A. It is the most important one, because its times decide how tools are unpacked. The other parts do not
  depend on each other. Skip what you have no environment for.
- Tick a test when it passed. If not, note the number, the Windows version and the message, and copy
  "WinSpace: Show Log". Passwords and tokens are not in the log, but names of folders and servers are.
- Whoever finishes a test also updates the place named under "Belongs to".

| Part | Needs | Time, estimated | Priority |
| --- | --- | --- | --- |
| [A. Four ways to work](#a-four-ways-to-work) | Windows 11, a server, SSH, a tunnel | 20 minutes for each way | first |
| [B. More in VS Code](#b-more-in-vs-code) | one of these machines | 30 minutes | second |
| [C. Command line](#c-command-line) | one of these machines, Node 20 | 20 minutes | second |
| [D. CI servers, scripts and agents](#d-ci-servers-scripts-and-agents) | the tool in question | as needed | third |
| [E. Shares and private repositories](#e-shares-and-private-repositories) | a second server, accounts | as needed | third |
| [F. Company computers](#f-company-computers) | domain, administrator rights | as needed | before use in a company |

## A. Four ways to work

Work package 0.4, problems [P04](problems.md#p04-start-time-with-active-defender-is-unknown) and
[P05](problems.md#p05-windows-11-and-real-remote-connections-are-untested). Go through the steps once for each way:

- [ ] Windows 11, local
- [ ] Windows Server, VS Code directly on the server
- [ ] Windows Server through Remote-SSH
- [ ] Windows Server through Remote Tunnels, once with VS Code and once with a browser

Preparation: install the VSIX, for remote ways [after connecting](remote.md#setting-up). Open an empty folder, trust it, run
"WinSpace: Create winspace.yaml" and choose a new module with 5.1 and 7.

| No. | Step | Expected |
| --- | --- | --- |
| A1 | Wait until the status bar shows WinSpace without a turning icon; "WinSpace: Show Log" | "Space ... is ready"; note the seconds of all steps |
| A2 | "WinSpace: Open Terminal" with 5.1, then with 7 | Name starts with `Space`; note the seconds until the prompt appears |
| A3 | `Get-Module -ListAvailable` | No modules that you installed on the machine yourself |
| A4 | Run all tests in the Test Explorer | Passed in both versions |
| A5 | In the terminal `$x = 1`. Only remote: interrupt the network for one minute, reconnect, then `$x` | `1` |
| A6 | In the terminal `powershell -NoProfile -Command "Start-Process ping -ArgumentList '-n 900 127.0.0.1'"`, then "WinSpace: Renew Space" | The window with `ping` closes; through SSH or a tunnel, look for `PING.EXE` in the Task Manager. The log does not contain "could not be added" ([P37](problems.md#p37-the-guard-cannot-take-processes-of-another-program)) |
| A7 | "Developer: Reload Window", then look at `%LOCALAPPDATA%\winspace\spaces` on the machine | Exactly one folder, with a new name |
| A8 | Close the window, wait 10 seconds, look again | Empty |
| A9 | Open the project, end VS Code in the Task Manager (remote: on the client), open it again | A space starts; remote, the old one may stay for up to 3 hours |
| A10 | "WinSpace: Check System" | No errors; note warnings |

| Way | Windows version | Defender active | Seconds: space / 5.1 / 7 | Failed steps |
| --- | --- | --- | --- | --- |
| Windows 11, local | | | | |
| Server, directly | | | | |
| Server, Remote-SSH | | | | |
| Server, tunnel with VS Code | | | | |
| Server, tunnel with browser | | | | |

## B. More in VS Code

| Done | No. | Step | Expected | Belongs to |
| --- | --- | --- | --- | --- |
| ☐ | B1 | Open the form of `winspace.yaml`, change a value, save; also once in the browser | The text contains the change | [remote.md](remote.md#differences-to-working-directly) |
| ☐ | B2 | Create a profile with another version of a module, open a terminal in both | Both run side by side with their own version | |
| ☐ | B3 | Add a large module such as `dbatools`, note the seconds | It loads; with Defender this can take long | [P04](problems.md#p04-start-time-with-active-defender-is-unknown) |
| ☐ | B4 | Use this module with two versions in a [`testMatrix`](configuration.md#testmatrix) and run the tests | One result for each combination | [configuration.md](configuration.md#testmatrix) |
| ☐ | B5 | Run the tests with coverage | The marked lines belong to your files | |
| ☐ | B6 | With an open terminal panel, reload a local window | Note whether a normal terminal without `Space` in its name appears | [P27](problems.md#p27-normal-terminal-after-reloading) |
| ☐ | B7 | On a computer where OneDrive has taken over "Documents": in a terminal `[Environment]::GetFolderPath('MyDocuments')` | Note whether the folder is in the space | [P10](problems.md#p10-some-user-folders-stay-real) |
| ☐ | B8 | Set `systemModules` to a list with `CimCmdlets` and run the tests in 7 | No warning "OS Information retrieval is not possible" | [P29](problems.md#p29-pester-warns-without-cimcmdlets) |
| ☐ | B9 | Use WinSpace for some days | Note if "not recognized" appears for a command of PowerShell itself | [P35](problems.md#p35-powershell-7-did-not-find-a-command-once) |
| ☐ | B10 | Complete Server Core machine through SSH or a tunnel, steps A1 to A8 | As in part A | [remote.md](remote.md#server-core) |
| ☐ | B11 | In a project with a large `node_modules`: enter it under [`clean`](configuration.md#clean), renew the space, note the seconds of "Cleaning the project" | The folder is gone; with Defender this can take long | [P04](problems.md#p04-start-time-with-active-defender-is-unknown) |
| ☐ | B12 | The same project: "Developer: Reload Window" several times | The space starts each time, without "another space works in this project" | [P23](problems.md#p23-parallel-spaces-share-the-project-folder) |
| ☐ | B13 | On Windows 11: add `setup: ["powershell -NoProfile -File x.ps1"]` with a script `x.ps1`, renew the space; then the same with `-ExecutionPolicy RemoteSigned` | Note whether the first one fails; the second one works | [configuration.md](configuration.md#setup) |
| ☐ | B14 | Run a task with colored output from "Tasks: Run Task", once through SSH or a tunnel; end it with Ctrl+C | Colors and umlauts are right, the program ends | [configuration.md](configuration.md#tasks) |
| ☐ | B15 | An entry in `.vscode/tasks.json` with a `problemMatcher` | Errors appear under "Problems" | [configuration.md](configuration.md#tasks) |
| ☐ | B16 | Open [`examples/node-app`](../examples/node-app/README.md), run the task `test`; note the seconds of all steps in the log | It passes; with Defender, unpacking Node and `npm ci` can take long | [P04](problems.md#p04-start-time-with-active-defender-is-unknown) |
| ☐ | B17 | Open [`examples/python-app`](../examples/python-app/README.md), run the task `test`; then with the Python extension of Microsoft installed, renew the space | It passes; note whether the extension finds `.venv` again and whether it keeps files in use | [configuration.md](configuration.md#tools) |
| ☐ | B18 | Add `git: "2.56.1.windows.2"` under `tools`. In a terminal of the space `git push` to a private repository, once through HTTPS and once through SSH | Note whether Git asks for a login, uses the stored one or fails | [P41](problems.md#p41-git-in-a-space-and-the-computer) |
| ☐ | B19 | On a computer without Git: a project with `git` and `clean` | The space starts and the folder is removed | [configuration.md](configuration.md#clean) |

## C. Command line

[Install](command-line.md#installing) it, then work in the project of part A in a normal console.

| Done | No. | Step | Expected | Belongs to |
| --- | --- | --- | --- | --- |
| ☐ | C1 | `winspace test` | All tests pass | [command-line.md](command-line.md) |
| ☐ | C2 | `winspace run -c "Start-Sleep 60"`, press Ctrl+C; then `$LASTEXITCODE` | `130`; the folder `spaces` contains only spaces of VS Code | [command-line.md](command-line.md) |
| ☐ | C3 | The same, but close the console window instead | After some seconds no process of the space runs; the next call removes its folder | [P20](problems.md#p20-programs-that-detach-themselves-survive) |
| ☐ | C4 | Unpack `winspace-cli.zip` in the Explorer without "Unblock" and call `winspace test` | A message about scripts that are not signed; with "Unblock" it works | [P34](problems.md#p34-scripts-of-the-command-line-can-be-blocked) |
| ☐ | C5 | `$id = winspace start`, then `winspace run --space $id -c "1"`, close the console, open a new one, `winspace list` | Note whether the space is still there | [command-line.md](command-line.md#several-calls-in-one-space) |
| ☐ | C6 | The same in an SSH session: disconnect and connect again | Note whether the space is still there | [command-line.md](command-line.md#several-calls-in-one-space) |
| ☐ | C7 | VS Code, "Spaces and storage": end the space of `winspace start` | It disappears; `winspace list` is empty | |

## D. CI servers, scripts and agents

| Done | No. | Step | Expected | Belongs to |
| --- | --- | --- | --- | --- |
| ☐ | D1 | Forgejo with a Windows runner: the [example](command-line.md#ci) with `winspace test --locked --junit` | Results appear; no space stays | [command-line.md](command-line.md#ci) |
| ☐ | D2 | ScriptRunner: a script that calls `winspace run` | Output and exit code arrive | [command-line.md](command-line.md) |
| ☐ | D3 | Two jobs at the same time under the same user | Both pass | [P36](problems.md#p36-first-test-runs-at-the-same-time-disturb-each-other) |
| ☐ | D4 | An agent with the [text for agents](command-line.md#agents): let it change a function and run the tests | It uses `winspace`, keeps its ID and starts a new space after `SPACE_NOT_FOUND` | [command-line.md](command-line.md#agents) |

## E. Shares and private repositories

| Done | No. | Step | Expected | Belongs to |
| --- | --- | --- | --- | --- |
| ☐ | E1 | Module with `path` on a share of a second server, working directly | The space starts | [P06](problems.md#p06-shares-through-ssh-or-a-tunnel) |
| ☐ | E2 | The same through Remote-SSH and through a tunnel | It starts, or the message names the login as possible reason | [P06](problems.md#p06-shares-through-ssh-or-a-tunnel) |
| ☐ | E3 | Switch the second server off and renew the space | A message; note after how many seconds | [P31](problems.md#p31-a-dead-server-can-block-all-file-access) |
| ☐ | E4 | A private feed with login under `powershell.repositories`; renew the space twice | Asked once, the module loads both times | [P30](problems.md#p30-real-company-repositories-are-untested) |
| ☐ | E5 | The same feed on the command line with `--login` | The module loads; the token is not in the output | [P30](problems.md#p30-real-company-repositories-are-untested) |

E4 and E5, for each service that you use:

- [ ] Azure Artifacts
- [ ] GitHub Packages
- [ ] Artifactory
- [ ] ProGet
- [ ] NuGet.Server
- [ ] Forgejo packages

## F. Company computers

| Done | No. | Step | Expected | Belongs to |
| --- | --- | --- | --- | --- |
| ☐ | F1 | Copy the [template](company-rules.md#setting-rules) and open the group policy editor | All rules appear with their texts | [company-rules.md](company-rules.md) |
| ☐ | F2 | Block a module by a policy of the domain, then `gpupdate`, then renew a space with this module | `BLOCKED_BY_COMPANY` with the contact | [company-rules.md](company-rules.md) |
| ☐ | F3 | The same through Intune | As F2 | [company-rules.md](company-rules.md) |
| ☐ | F4 | `TemplateFolder` on a real server; then switch the server off and use "Refresh Templates" | Templates appear; later the reason after at most 10 seconds, and spaces still start | [P31](problems.md#p31-a-dead-server-can-block-all-file-access) |
| ☐ | F5 | A mirror for the PowerShell Gallery and for PowerShell 7, with the internet blocked | A space starts | [company-rules.md](company-rules.md#mirrors) |
| ☐ | F6 | Computer with App Control or AppLocker: steps A1 to A6 | Note what is blocked. If only the guard is blocked, the space works and the log says so | [P20](problems.md#p20-programs-that-detach-themselves-survive) |
| ☐ | F7 | Execution policy `AllSigned` by group policy | Note the message | [P34](problems.md#p34-scripts-of-the-command-line-can-be-blocked) |
| ☐ | F8 | Virus scanner of the company instead of Defender: part A | Nothing is reported or deleted; note the seconds | [P20](problems.md#p20-programs-that-detach-themselves-survive) |
| ☐ | F9 | `NodeMirror` and an `.npmrc` with an internal registry, with the internet blocked: `examples/node-app` | The space starts and the tests pass | [company-rules.md](company-rules.md#mirrors) |
| ☐ | F10 | The same with `PythonMirror` and `PIP_INDEX_URL`: `examples/python-app` | The space starts and the tests pass | [company-rules.md](company-rules.md#mirrors) |
| ☐ | F11 | `GitMirror` with the internet blocked: a project with `git`, without a lock file | The space starts | [company-rules.md](company-rules.md#mirrors) |

Never switch protection off for a test on a computer that you work with.

## Not in this list

.NET, the debugger and the proxy settings are not built yet. They get automatic tests with their
[work packages](work-packages.md). What still needs a person is then added here.

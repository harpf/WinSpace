# Command line

`winspace` does without VS Code what the extension does in it: it creates a fresh space from
`winspace.yaml`, runs something in it and deletes it. It is meant for CI servers such as Forgejo,
for scheduled scripts and for agents. For daily work, the extension stays the main way. Both use the same
`winspace.yaml` and lock files, and can run at the same time.

**State:** early version, tested automatically on Windows Server 2022 and 2025 with PowerShell 5.1 and 7.
**Not tested:** Windows 11, a real Forgejo runner, ScriptRunner, and Ctrl+C in a real console. See the
[open manual tests](manual-tests.md#c-command-line).

Contents: [Installing](#installing) · [Commands](#commands) · [Several calls](#several-calls-in-one-space) · [Options](#options) ·
[Exit codes](#exit-codes) · [JSON](#json) · [CI](#ci) · [Logins](#logins) · [Coverage](#coverage) · [Agents](#agents) · [Limits](#limits)

> A space is not a security sandbox. Programs in it have your rights. Calling `winspace` in a
> project runs its code, like `npm test`. There is no question whether you trust the project.

## Installing

Needs Node 20 or later on the computer; the extension does not need it.

1. Open the newest successful run of the workflow
   [CI](https://github.com/harpf/WinSpace/actions/workflows/ci.yml) and download `winspace-cli`.
2. Before unpacking, open the properties of the ZIP file and choose "Unblock", or run
   `Unblock-File winspace-cli.zip`. Otherwise Windows may refuse the scripts in it, see
   [P34](problems.md#p34-scripts-of-the-command-line-can-be-blocked).
3. Unpack it to a folder of your choice and add this folder to `PATH`.

The folder contains `winspace.cmd`, `winspace.cjs` and the folder `scripts`. All of them must stay together.

## Commands

```powershell
winspace check
winspace test
winspace test --locked --junit results.xml
winspace test tests\Module.Tests.ps1 --powershell 5.1
winspace run Build.ps1 -Configuration Release
winspace run -c "Get-Module -ListAvailable"
winspace exec -- cmd /d /c build.cmd
winspace start
```

| Command | Effect |
| --- | --- |
| `check` | Checks `winspace.yaml` or a profile and the [rules of the company](company-rules.md). Creates no space |
| `test [file or folder ...]` | Runs Pester tests as the Test Explorer does: every version of PowerShell, or every combination of the [test matrix](configuration.md#testmatrix), in a space of its own. Without names all tests of the project |
| `run <script.ps1> [arguments]` | Runs a script in PowerShell. The module of the project is loaded as in a terminal |
| `run -c <text>` | Runs commands in the same way |
| `exec -- <program> [arguments]` | Runs any program that is in the space or belongs to Windows |
| `start` | Creates a space for [several calls](#several-calls-in-one-space) and prints its ID |
| `list` | Shows these spaces |
| `end <id>` | Ends one of them |

- Every call creates its own space and deletes it at the end, unless it names one with `--space`. Files in `TEMP` or `$HOME` of one call are not there
  in the next. The project folder is the real one, so results belong there.
- `run`, `exec` and `start` remove the folders under [`clean`](configuration.md#clean) and run [`setup`](configuration.md#setup) first. They stop if another space works
  in the project, for example in VS Code. Use a profile with `clean: []` and `setup: []` in this case.
- If `setup` takes long, `winspace start` saves this time for all further calls.
- Everything the call has started ends with it, also programs in the background, see
  [P20](problems.md#p20-programs-that-detach-themselves-survive).
- `run` uses PowerShell 7 if `winspace.yaml` lists it, otherwise 5.1. `--powershell` chooses another one.
- Prefer `run` to `exec -- pwsh`. A PowerShell started directly does not block `Install-Module`, and
  can see modules for all users, see [P01](problems.md#p01-new-powershell-processes-see-modules-of-the-computer).
- `run` cannot ask questions, so `Read-Host` fails instead of waiting forever.
- `exec` does not start batch files itself. Use `cmd /d /c`.
- `winspace.lock` is written as in VS Code. Commit it, so that all computers load the same. With `--locked` it
  is only read, see [CI](#ci).

## Several calls in one space

A fresh space for every call takes several seconds. If many calls follow one another, for example from an agent, they can share one:

```powershell
$id = winspace start
winspace run --space $id -c 'Set-Setting -Path $env:TEMP\a.conf -Name host -Value localhost'
winspace exec --space $id -- cmd /d /c build.cmd
winspace end $id
```

Use single quotes for text with variables, otherwise your own PowerShell fills them in before the call.

- **Only a call that names the space uses it.** All others still get their own empty one, and `winspace test` always does.
- **What stays between calls:** files in `TEMP` and `$HOME`, and programs in the background. Variables and loaded modules do
  not stay, because every call starts a new PowerShell.
- **It ends** with `winspace end`, or by itself after 30 minutes without a call. A running call counts as use. An ended space
  cannot be used again. VS Code shows these spaces under "Spaces and storage" and can end them too.
- **It keeps the state of its start.** This includes `winspace.yaml`, the lock file and environment variables. If one of the two files has changed, each call
  says so in the error output. Start a new space to use the changes.
- `--project`, `--profile`, `--locked`, `--login` and `--allow-http` belong to `start`, not to the calls. Paths of scripts start
  at the current folder of the call; programs run in the folder of the project.
- Several calls can run at the same time. If a call is cancelled, only its program ends.
- **Input and output** are passed on unchanged, but programs see no console. They may therefore leave out colors.
- A login is used while the space is created and then dropped.

**How it works:** `start` leaves a hidden Node process behind, which owns the space, and its
[guard](how-a-space-works.md) of about 90 MB. Calls reach it through a named pipe with a random name and a secret in the folder of the space, so
only users who can read this folder can use it. If you use `--root`, choose a folder that others cannot read.

**Limit:** if the tool that calls `winspace start` ends everything it has started, the space ends too. CI servers
usually do this at the end of a job.

## Options

Options stand before the script or program. Everything behind it is passed on unchanged.

| Option | Commands | Effect |
| --- | --- | --- |
| `--project <folder>` | `check`, `test`, `run`, `exec`, `start` | Folder with `winspace.yaml`. Default: the current folder |
| `--profile <name>` | as `--project` | Uses `winspace.<name>.yaml`, see [profiles](configuration.md#profiles) |
| `--powershell <version>` | `test`, `run` | One version from `winspace.yaml`; with `test` also from the [test matrix](configuration.md#testmatrix) |
| `--locked` | `test`, `run`, `exec`, `start` | Loads only what the lock file names and never changes it, see [CI](#ci) |
| `--space <id>` | `run`, `exec` | Runs in a space that `start` has created, see [several calls](#several-calls-in-one-space) |
| `--idle <minutes>` | `start` | The space ends after this time without a call, 1 to 1440. Default: 30 |
| `--json` | `check`, `test`, `start`, `list` | Writes the result as [JSON](#json) |
| `--junit <file>` | `test` | Also writes the result as JUnit, after a complete run |
| `--coverage <file>` | `test` | Also writes which commands were executed, see [coverage](#coverage) |
| `--login <address>=<name>` | `test`, `run`, `exec`, `start` | Login for a repository, see [logins](#logins). Can be repeated |
| `--root <folder>` | all | Folder for spaces and downloads. Default: `%LOCALAPPDATA%\winspace`, shared with VS Code. The setting `winspace.root` does not apply here |
| `--allow-http <host>` | as `--project` | Allows a host without HTTPS. Can be repeated |
| `--quiet` | all | No messages about the progress |

`winspace.cmd` runs through `cmd`, which changes characters such as `%`, `^` and `&` in arguments. If you
need them, put the commands into a script, or call `node <folder>\winspace.cjs` directly.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success |
| 1 | `test`: a test has failed. `check`: the configuration is not valid |
| 125 | WinSpace could not do it, for example a wrong option or a failed download |
| 130 | Cancelled |
| others | `run`, `exec`: code of the script or program |

`run` returns the code of `exit`, 1 after an error that ends the script, and otherwise the code of the
last program that the script has started.

## JSON

With `--json`, the standard output contains only the result. All other messages, also those of Pester, go to
the error output. `version` changes only if programs that read the result must change; new fields can
appear at any time.

```json
{
  "version": 1,
  "ok": false,
  "project": "C:\\work\\my-module",
  "profile": "",
  "runs": [
    {
      "label": "PowerShell 5.1",
      "powershell": "5.1",
      "ok": false,
      "tests": [
        { "file": "C:\\work\\my-module\\tests\\A.Tests.ps1", "line": 3, "name": "A.adds", "result": "failed", "milliseconds": 12, "message": "Expected 2, but got 3.", "failedAt": 4 }
      ],
      "errors": [],
      "modules": [{ "name": "Pester", "version": "6.3.0", "path": "...", "origin": "space" }]
    }
  ]
}
```

- `result` is `passed`, `failed` or `skipped`. `errors` lists problems outside of single tests.
- `origin` is `space`, `system`, `project` or `outside`. `outside` means that a module of the computer was used.
- With a [test matrix](configuration.md#testmatrix), `runs` has an entry for each combination, and `matrix` in it names the
  versions of its modules, for example `{ "dbatools": "1.1.145" }`. `label` is meant for people.
- With `--coverage`, `coverage` contains `percent`, `commands`, `executed` and `files`, each with its `missedLines`,
  for all versions together.
- `start` returns `id`, `project`, `profile` and `idleMinutes`. `list` returns `spaces`, each with these fields, `created` and `lastUse`.
- After `SETUP_FAILED`, `error` also has `details` with the last lines of the output.
- `check` returns `problems` with `file`, `message` and, if known, `line`, `column` and `code`.
- If WinSpace itself fails, `error` contains `code` and `message`. The codes are explained in the
  [technical plan](technical-plan.md#12-errors-and-logging). `runs` then has only the versions that were finished.

## CI

Example for Forgejo or GitHub Actions with a Windows runner. *Not tested with Forgejo.*

```yaml
jobs:
  test:
    runs-on: windows
    steps:
      - uses: actions/checkout@v4
      - run: winspace check
      - run: winspace test --locked --junit results.xml
```

**`--locked`** makes sure that a CI run uses exactly what was committed:

- If a tool or module is missing in the lock file, or has another version or source, the run stops with
  `LOCK_OUTDATED` before it looks for it. Entries that are not needed do not matter.
- Downloads are compared with their checksums, with and without this option.
- A module with a `path` outside of the project must have the content that the lock file names. Inside the project,
  Git decides on the content, so only its version and path are compared.
- To update the file, start the space in VS Code or run `winspace test` without the option, then commit it.

- Runners need access to the addresses named in `winspace.lock`, or [mirrors](company-rules.md#mirrors).
- Two jobs can run at the same time. They share only verified downloads.
- If a job is killed, its space stays. The next call of `winspace` or VS Code deletes it.

## Logins

VS Code asks for logins and keeps them, see [logins for repositories](configuration.md#logins-for-repositories). The
command line cannot ask, so it takes them from environment variables, for example from the secrets of a CI server:

```yaml
      - run: winspace test --locked --login "https://feed.example/nuget/v3/index.json=FEED_LOGIN"
        env:
          FEED_LOGIN: ${{ secrets.FEED_LOGIN }}
```

- The variable contains `user:token`. What services expect as user name is in the
  [table](configuration.md#logins-for-repositories).
- The address must be the same as under `powershell.repositories`. WinSpace takes it from the call, so a changed
  `winspace.yaml` alone cannot send the token to another address.
- The token is sent only to the host of this address and only through HTTPS. WinSpace stores it nowhere and shows it in no
  message, and the space does not get the variable.
- **Limit:** programs in the space run with your rights and could read the memory of WinSpace. Use a token that
  can only read packages, and do not give it to runs with code that you do not trust.

## Coverage

`winspace test --coverage out\coverage.xml` counts which commands of the module were executed by the tests. The file has the
format of Cobertura. It needs `powershell.module`. What is counted is described under
[coverage in the configuration reference](configuration.md#coverage).

```text
PowerShell 5.1: 10 passed, 0 failed, 0 skipped
PowerShell 7.6.11: 10 passed, 0 failed, 0 skipped
Coverage: 100 % (26 of 26 commands)
```

The percentage does not change the exit code.

## Agents

An agent can use the same commands. This keeps its work reproducible and the computer clean.
**It does not protect the computer from the agent**, because programs in a space have the rights
of the user who starts them. Real protection is planned, see
[section 17 of the technical plan](technical-plan.md#17-after-version-1-protection-for-agents-and-untrusted-code).

Until then, give agents only tasks that you would run yourself, and preferably an account without
administrator rights. Useful instructions for an agent:

```text
Start once with: winspace start. It prints an ID.
Run PowerShell only with: winspace run --space <id> -c "<commands>"
Run tests with: winspace test --locked --json --quiet
Exit code 125 means that WinSpace failed, not the test.
If the space has ended (SPACE_NOT_FOUND), start a new one.
Keep results in the project folder. End with: winspace end <id>
```

## Limits

- **Time:** a call without `--space` takes the time for a new space, see [measurements](measurements.md).
- **No terminal:** for interactive work use VS Code.
- `Install-SpaceModule` exists only in terminals of VS Code.

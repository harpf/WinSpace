# Configuration reference

A project is configured by one file: `winspace.yaml` in the project folder. Commit it
to your repository, together with `winspace.lock`. [Profiles](#profiles) add variants of it.

> **State of development.** The current extension checks everything described here. It can
> carry out `space`, `tools.powershell`, `tools.node`, `tools.python`, `env`, `powershell.module`, `powershell.systemModules` and
> `powershell.dependencies` from the PowerShell Gallery, a folder or `powershell.repositories`, `powershell.tests`, `clean`, `setup` and `tasks`. With
> `tools.git` the space does not start and the message names the
> entry. Their effects described here are planned, see the [technical plan](technical-plan.md).

- [Smallest file](#smallest-file) · [Complete example](#complete-example)
- [Creating the file](#creating-the-file) · [Basic rules](#basic-rules)
- Entries: [version](#version) · [name](#name) · [space](#space) · [tools](#tools) ·
  [powershell](#powershell) · [clean](#clean) · [env](#env) · [setup](#setup) ·
  [tasks](#tasks)
- [Tests with Pester](#tests-with-pester) · [Profiles](#profiles) · [View in the side bar](#view-in-the-side-bar) · [Help while writing](#help-while-writing) · [Form or text](#form-or-text) · [Managing modules](#managing-modules) · [Spaces and storage](#spaces-and-storage) · [Managing profiles and templates](#managing-profiles-and-templates) · [Checking the system](#checking-the-system) · [Templates](#templates)
- [Examples for typical projects](#examples-for-typical-projects)
- [Settings in VS Code](#settings-in-vs-code)
- [Error messages](#error-messages)

## Creating the file

The command **WinSpace: Create winspace.yaml** proposes a file for the open folder. There is
also a button for it in the WinSpace view.

| Found in the folder | Result |
| --- | --- |
| One module manifest (`.psd1` with `ModuleVersion`) | File for this module |
| Several manifests | Asks which module the project is about |
| No manifest | Creates a small module with a first test, or a file for a project with scripts only |

- The file contains PowerShell 5.1, the newest LTS version of PowerShell 7 and the newest
  supported Pester. If the manifest names only one edition, for example
  `CompatiblePSEditions = 'Core'`, only that PowerShell is listed.
- A folder `tests` or `test` is entered as `tests`.
- Without a network, WinSpace takes the versions it knows and says so in the log.
- Existing files are never overwritten. The space starts as soon as the file exists; change
  the file afterwards as you like.
- Projects for Node and Python are not proposed yet.

## Smallest file

```yaml
version: 1
name: my-project
```

## Complete example

```yaml
version: 1
name: my-project

space:
  autostart: true

tools:
  powershell: ["5.1", "7.6.11"]
  node: "22.11.0"
  python: "3.14.11"
  git: "2.47.1"

powershell:
  module: MyModule/MyModule.psd1
  tests: tests
  systemModules: [Dism, Microsoft.PowerShell.Archive]
  repositories:
    company: https://pkgs.dev.azure.com/org/project/_packaging/feed/nuget/v3/index.json
    share: \\server\psrepository
  dependencies:
    Pester: "6.3.0"
    Company.Tools:
      version: "2.0.0"
      repository: company
    Company.Common:
      version: "1.4.0"
      path: ..\Company.Common

clean:
  - node_modules
  - .venv

env:
  APP_ENV: dev
  DATA_DIR: ${space}\data

setup:
  - npm ci
  - python -m venv .venv

tasks:
  test: npm test
  build: npm run build
```

## Basic rules

- **Versions are exact and in quotes.** `"22.11.0"` is right. `"22"`, `latest` and
  `22.11` are errors. Without quotes, YAML would read `3.10` as the number 3.1.
- **Unknown entries are errors.** A typing mistake is reported with a suggestion.
- **Only `version` and `name` are required.** Leave out what you do not need.
- **Paths** may use `/` or `\`. They are relative to the project folder and must stay
  inside it. Exceptions are `path` and `repositories` under `powershell`.
- **Backslashes** need no special care without quotes or in single quotes:
  `path: ..\Common` or `path: '..\Common'`. In double quotes each one is doubled:
  `"..\\Common"`.
- **No passwords or tokens** in this file. It is committed.

## `version`

Required. Always `1`. It is the version of the file format, not of your project.

## `name`

Required. Name of the project. Letters, digits, `.`, `_` and `-`; the first character is
a letter or digit.

## `space`

| Entry | Values | Default | Effect |
| --- | --- | --- | --- |
| `autostart` | `true`, `false` | `true` | Create the space as soon as the trusted project opens. With `false` you start it yourself. |

A space is always empty at the start. There is no setting to keep an old one.

## `tools`

**Everything here is optional.** A space contains only the tools that you list. WinSpace never adds Node, Python or Git by itself and
does not use those of the computer in a space. A PowerShell project needs neither Node nor Git. Two things on the *computer* are separate from this: the
[command line](command-line.md#installing) runs with Node, and [`clean`](#clean) asks Git before it deletes a folder that exists.

Tools of the space. What is not listed is not available, apart from what Windows itself
brings along.

| Entry | Values | Example |
| --- | --- | --- |
| `powershell` | list of `"5.1"` and at most one exact 7.x version | `["5.1", "7.6.11"]` |
| `node` | exact version | `"22.11.0"` |
| `python` | exact version | `"3.14.11"` |
| `git` | exact version, optionally with the Windows revision | `"2.47.1"` or `"2.47.1.windows.2"` |

- Windows PowerShell 5.1 belongs to Windows. Its exact version cannot be chosen.
- Tests run in every listed version of PowerShell.
- `git` follows in milestone M2.
- **Node** brings `npm`, `npx` and `corepack`. It is loaded only if `node` is listed, as a ZIP file from nodejs.org with its published checksum. Test runs
  with Pester do not load it.
  - `npm install --global` puts packages into the space. They end with it, so list them under [`setup`](#setup) if they are always needed.
  - The cache of `npm` is empty in every new space. Packages are loaded again each time; `package-lock.json` decides about their versions and checksums.
  - The settings in the `.npmrc` of your user profile do not reach the space. An `.npmrc` in the project works. **Private registries
    that need a login are not supported yet,** see [P39](problems.md#p39-private-npm-registries-with-a-login). Never write a token into the project.
  - A complete example is in [`examples/node-app`](../examples/node-app/README.md).
- **Python,** from 3.11, is loaded only if `python` is listed, as a ZIP file from python.org with its published checksum. Test runs with Pester do not
  load it. Older versions have no checksum there and are refused.
  - Packages belong in a virtual environment of the project. Create `.venv` under [`setup`](#setup); `python` then means the one in `.venv`. `pip` outside of
    it is blocked, so that nobody expects packages to stay in the space.
  - **`.venv` belongs under [`clean`](#clean).** It points to the Python of its space and does not work after that has ended.
  - The cache of `pip` is empty in every new space. `requirements.txt` decides about the versions; with `--hash` and `--require-hashes` also about the checksums.
  - `pip.ini` of your user profile does not reach the space. Private package indexes with a login are not supported yet, see
    [P39](problems.md#p39-private-npm-registries-with-a-login).
  - The command `py` belongs to the computer, if it is installed there, and starts Pythons of the computer. Use `python`, see
    [P40](problems.md#p40-the-command-py-starts-pythons-of-the-computer).
  - Python 3.12.11 and later of this line, for example, do not exist for Windows. The message then names the newest version that does.
  - A complete example is in [`examples/python-app`](../examples/python-app/README.md).

## `powershell`

Needs at least one version under `tools.powershell`.

| Entry | Values | Default | Effect |
| --- | --- | --- | --- |
| `module` | path of a `.psd1` or `.psm1` file | none | Module you develop in this project. It is loaded in terminals. |
| `tests` | folder | whole project | Where `*.Tests.ps1` files are searched |
| `systemModules` | `all` or a list of names | `all` | Which modules of Windows and PowerShell may be used |
| `repositories` | name and address | none | Further sources beside the PowerShell Gallery |
| `dependencies` | name and version or source | none | Modules that are loaded into the space |
| [`testMatrix`](#testmatrix) | versions of PowerShell and modules | none | Runs the tests with every combination |

Modules installed on the computer are never available in a space, neither from the user
profile nor from `C:\Program Files`. A space can therefore use version 2 of a module
while version 1 is installed on the computer.

### `systemModules`

Everything that belongs to Windows and PowerShell:

```yaml
version: 1
name: all-system-modules
tools:
  powershell: ["5.1"]
powershell:
  systemModules: all
```

Only what is listed:

```yaml
version: 1
name: only-listed-modules
tools:
  powershell: ["5.1"]
powershell:
  systemModules: [Dism]
  dependencies:
    Pester: "6.3.0"
```

With a list, a module is available only if it is under `systemModules` or
`dependencies`, or is the module of the project. This also applies to modules that
another module needs: they must be named, otherwise the start stops and tells you which
one is missing (`MODULE_NOT_LISTED`). `[]` allows no system module.

Good to know:

- Names are found while writing, and in the form under "Modules of Windows and PowerShell".
- A name that no configured PowerShell has stops the start with `MODULE_NOT_AVAILABLE`. If only
  one version lacks it, the log says so. Which modules exist depends on Windows: servers have
  others than Windows 11, and some come with a Windows feature.
- In 5.1, listed modules and those under `dependencies` are loaded at the start, because 5.1
  could otherwise not keep the others out. Tests must import the module of the project themselves.
- PowerShell 7 terminals keep PSReadLine, which edits the command line. Tests do not get it.
- Pester shows a warning about "OS Information" in PowerShell 7 if `CimCmdlets` is not listed.
  Tests are not affected.
- The list applies to terminals and test runs. If your code starts another PowerShell 5.1, that
  one finds all modules of Windows again, but still none that was installed later.

Three modules are always there, because PowerShell does not work without them:
`Microsoft.PowerShell.Management`, `Microsoft.PowerShell.Utility` and
`Microsoft.PowerShell.Security`.

### `dependencies`

| Form | Source |
| --- | --- |
| `Pester: "6.3.0"` | PowerShell Gallery |
| `version` and `repository` | a repository from `repositories`, or `PSGallery` |
| `version` and `path` | a folder with the module |

- `repository` and `path` cannot be used together.
- Versions have two to four numbers and can have a suffix such as `-beta1`.
- A module comes only from the named source. If it is missing there, the start stops. The
  PowerShell Gallery is not tried instead, because a public package could have the same
  name.
- Names that differ only in upper and lower case count as the same module.

**Modules from a folder** (`path`)

```yaml
powershell:
  dependencies:
    Company.Common: { version: "1.4.0", path: ../Company.Common }
    Company.Tools: { version: "2.0.0", path: '\\server\modules\Company.Tools' }
```

- `path` can be relative to the project, absolute or a network share. Better use the address
  of a share than a drive letter, because the letter does not exist in every session.
- The folder contains `<name>.psd1` or a subfolder named after the version with this file. A module
  without a manifest is not possible.
- `version` must match the manifest, otherwise the start stops with `MODULE_VERSION_MISMATCH`.
- WinSpace copies the folder into every new space and only reads the original. Links and the folders
  `.git`, `.vs`, `.vscode`, `.venv` and `node_modules` are left out. After a change in the folder,
  renew the space.
- If the content has changed since the last start but the version has not, the log contains a
  warning. The space starts anyway, because such modules are often under development.
- What the module needs must be listed too, unless it belongs to Windows or PowerShell. WinSpace
  stops with `MODULE_NOT_LISTED` instead of searching the Gallery, because the name could be internal.

### `testMatrix`

Runs the tests with several versions, for example to check whether a module works with an older version of
another one. Without it, tests run once for each version under `tools.powershell`.

```yaml
version: 1
name: my-module
tools:
  powershell: ["5.1", "7.6.11"]
powershell:
  dependencies:
    Pester: "6.3.0"
    dbatools: "2.1.0"
  testMatrix:
    powershell: ["5.1", "7.6.11", "7.7.0"]
    dependencies:
      dbatools: ["1.1.145", "2.1.0"]
```

| Entry | Meaning |
| --- | --- |
| `powershell` | Versions for tests, also several 7.x. Default: those under `tools.powershell` |
| `dependencies` | For each module a list of versions. The module must also be listed under `powershell.dependencies` |

- **Every combination is a test run of its own** with a fresh space. This example has 3 x 2 = 6 runs. The Test
  Explorer shows each as an entry, such as "PowerShell 5.1, dbatools 1.1.145".
- **Terminals do not change.** They keep the versions under `tools` and `dependencies`. If a list does not contain
  the usual version, it is not tested.
- **Time and space:** the runs follow one another, because tests can write to the project folder. Each version of
  PowerShell 7 needs about 100 MB for its archive. At most 50 combinations are possible.
- **Not every combination has to work.** An old module may need modules that contradict others; this run then
  stops with `MODULE_CONFLICT`, and the command line ends. Single combinations cannot be excluded yet.
- **Lock file:** under `testMatrix`, it contains for each combination only what differs from the usual entries. WinSpace
  before 0.24.0 removes this part when it writes the file.
- **Profiles** change single entries. `testMatrix:` without a value removes the whole matrix, and a module without a
  value takes only this one out of it.

### `repositories`

| Kind | Address |
| --- | --- |
| NuGet v3: Azure Artifacts, GitHub Packages, Artifactory | web address ending in `index.json` |
| NuGet v2: NuGet.Server | web address without `index.json` |
| Folder or network share with `.nupkg` files | path |

- The name is free, except `PSGallery`, which stands for the PowerShell Gallery.
- The address must not contain a login, `?` or `#`. Web addresses need HTTPS; for exceptions see
  `winspace.allowHttpFor` under [settings](#settings-in-vs-code).
- A folder can be relative to the project. It contains the files `<name>.<version>.nupkg`, as
  `Publish-Module` creates them, or the subfolders `<name>\<version>`.
- A module comes only from its repository, and what it needs is looked up only there. If it is
  missing there, name it with its source under `dependencies`.
- If modules from two repositories need the same module, the start stops until it is named too.
  Otherwise a public package could take the place of an internal one with the same name.
- Repositories registered with `Register-PSRepository` on the computer are not used.
- Repositories with a login are described [below](#logins-for-repositories).
- Container registries such as Azure Container Registry are not supported yet.

### Logins for repositories

If a repository wants a login, WinSpace asks for user name and token when the space starts. Check the
address in the question: it comes from `winspace.yaml`, and a project of somebody else could name
any address.

| Service | User name | Token |
| --- | --- | --- |
| Azure Artifacts | any text | personal access token with the right "Packaging (Read)" |
| GitHub Packages | your GitHub name | classic personal access token with `read:packages` |
| Others | as given by the administrator | password or token |

- WinSpace stores a login only after the repository has accepted it, in the secret storage of VS Code
  and for exactly this address. Other projects with the same address use it too.
- The command line takes logins from environment variables instead, see [there](command-line.md#logins).
- It is sent only to the host of this address, not to others after a redirect, and only through HTTPS.
- It does not reach the space, its environment variables, the project, the lock file or the log. Code in
  a space can therefore not use it, but it still has your rights on the computer.
- If the repository refuses a stored login, WinSpace asks again. Without an answer the start stops.
- **WinSpace: Delete Stored Login** removes logins. Delete the token at the service too if it may be known
  to others.
- A company mirror of the PowerShell Gallery cannot have a login.

### Servers for shares

This concerns modules with a `path`, `repositories` and [templates of a company](company-rules.md#templates) with an
address such as `\\server\folder`. VS Code lets extensions read only from servers that you have allowed:

1. Open the setting `security.allowedUNCHosts` and add the name of the server exactly as in the address, for
   example `server` or `server.example.com`.
2. Close all windows of VS Code and start it again.

Allow only servers that you trust, because Windows sends them your login. WinSpace does not change
this setting. Through a connection, see [working on a server](remote.md#differences-to-working-directly).

## `clean`

List of folders in the project that are removed at every start, so that nothing old
stays behind, for example `node_modules` or `.venv`.

```yaml
version: 1
name: my-app
clean:
  - node_modules
  - packages/web/dist
```

A folder is removed only if Git ignores it and it contains no tracked files. All entries
are checked before the first one is removed; if one is refused, nothing is deleted.
Links inside are removed, but not what they point to.

Not allowed are the project folder, `.git`, paths with `..`, absolute paths, wildcards
and names that end with a dot or space.

**When:** at every start and renewal of a space in VS Code and at `winspace run`, `exec` and `start`. Test runs with Pester and
calls with `--space` do not clean. The files are deleted at once and do not go to the recycle bin.

**Several spaces in one project:** all of them work in the same folder. WinSpace therefore does not clean while another space
uses it, and the start stops with "cannot be cleaned, because another space works in this project". This concerns other
profiles, other windows and `winspace start`. You can

- end the other space, see [Spaces and storage](#spaces-and-storage), or
- use a profile with `clean: []`, and `setup: []` if there are such commands. It starts beside others and uses the folders as they are.

After a lost connection to a server, the old space can stay for up to 3 hours, see [working on a server](remote.md). WinSpace
does not see spaces of other users, or those with another `winspace.root`.

## `env`

Additional environment variables. Values are texts; put numbers and `true` in quotes.

| Placeholder | Meaning |
| --- | --- |
| `${project}` | folder of the project |
| `${space}` | folder of the current space |

Names consist of letters, digits and `_`. Variables of your computer are not passed on,
except for a fixed list that Windows needs and proxy settings.

## `setup`

Commands that prepare a new space, for example `npm ci`. They run one after the other in
the project folder with `cmd.exe`. The first error stops the start.

```yaml
version: 1
name: my-module
tools:
  powershell: ["5.1", "7.6.11"]
setup:
  - echo Prepared by %USERNAME%>%WINSPACE%\note.txt
  - pwsh -NoProfile -File build/Prepare.ps1
```

- **When:** at every start and renewal of a space in VS Code and at `winspace run`, `exec` and `start`, after [`clean`](#clean) and after the
  modules are loaded. Test runs with Pester and calls with `--space` do not run it.
- **Error:** every exit code other than 0. The message names the command and the code. The output is in the log
  ("WinSpace: Show Log"), on the command line in the error output.
- **Each command is on its own.** Changed variables and `cd` do not reach the next one. Connect commands with `&&`, or use a script.
  Every entry is one line; WinSpace refuses longer ones, because `cmd.exe` would ignore the rest.
- **No questions:** a command that waits for input gets none. Use options such as `--yes`.
- **No time limit.** A command that hangs can be cancelled with "WinSpace: End Space" or Ctrl+C.
- **Only tools of the space** and programs of Windows are found, as in a terminal. Changes to the user profile end with the space,
  changes in the project folder stay.
- **PowerShell scripts:** Windows 11 does not run scripts in 5.1 by default. Write `powershell -NoProfile -ExecutionPolicy RemoteSigned -File ...`.
- **Umlauts:** the commands run with the code page for UTF-8. Programs that ignore it can still show wrong characters in the log.
- **Several spaces:** another space of the same project waits until `setup` has ended. A profile that should run beside others usually needs
  `clean: []` and `setup: []`, so that it does not change the common folder.
- A project folder on a share needs a drive letter, because `cmd.exe` cannot work in `\\server\share`.

Setup commands run with your user rights. WinSpace runs them only in workspaces that you
trust in VS Code.

## `tasks`

Named commands that appear as tasks in VS Code. They run in the space with `cmd.exe`.
Names follow the same rule as `name`.

```yaml
version: 1
name: my-module
tools:
  powershell: ["7.6.11"]
tasks:
  build: pwsh -NoProfile -File build/Build.ps1
  docs: pwsh -NoProfile -Command "Get-Command -Module MyModule > docs.txt"
```

**Starting:** "WinSpace: Run Task", the menu of the status bar, a profile in the WinSpace view, or "Tasks: Run Task" of VS Code. The name `build` also belongs to
the build tasks (Ctrl+Shift+B), `test`, `clean` and `rebuild` to their groups.

- A task runs in the space of the active profile, together with the terminals. If there is no space, it starts first.
- New and changed tasks need no new space. WinSpace reads the command at every start of the task.
- **End:** Ctrl+C in the terminal of the task or "Tasks: Terminate Task" ends the command with everything it started.
- **Colors:** the output does not go to a real console. WinSpace sets `FORCE_COLOR` and `CLICOLOR_FORCE`, which many programs follow. `NO_COLOR` under
  [`env`](#env) switches this off. PowerShell 7 removes colors itself in this case; `$PSStyle.OutputRendering = 'Ansi'` in the script keeps them.
- **No input:** programs that ask questions or show menus belong in a terminal of the space.
- One line, UTF-8 and no project on a share without a drive letter, as for [`setup`](#setup).
- The command line has no tasks. `winspace exec -- cmd /d /c "<command>"` does the same.

For more settings of VS Code, such as a `problemMatcher` that marks errors in the editor, write an entry in `.vscode/tasks.json`. `profile` is optional:

```json
{
  "version": "2.0.0",
  "tasks": [
    { "type": "winspace", "task": "build", "profile": "old", "problemMatcher": "$tsc" }
  ]
}
```

## Tests with Pester

The Test Explorer of VS Code lists all `*.Tests.ps1` files for each version of PowerShell in
the active profile, or for each combination of the [test matrix](#testmatrix). Single tests appear after their first run.

- **Every run gets a new space for each version** and deletes it afterwards. It does not
  touch the space of your terminals. The versions run one after the other.
- **Pester must be listed** under `powershell.dependencies`. WinSpace supports only the
  newest generation, **Pester 6**, tested with 6.3.0. Other versions are marked as an error
  in the editor. Pester 6 needs Windows PowerShell 5.1 or PowerShell 7.4 and later. The
  Pester project describes the [changes from version 5](https://github.com/pester/Pester/releases/tag/6.0.0).
- **The module of the project** is copied into the space. `Import-Module MyModule` loads this
  copy. Folders such as `.git`, `node_modules` and links are not copied. A test that loads
  the module by a path, for example `$PSScriptRoot\..\MyModule.psd1`, uses the project folder.
- Tests start in the project folder. Files they write there stay.
- A single test runs its whole file, because Pester works that way here.
- A failed `BeforeAll`, `AfterAll` or a syntax error marks the file as failed.
- **Loaded modules:** after a run, "WinSpace: Show Log" lists every module that was loaded, with
  version and path, also those that a test has removed again. The word in brackets says where it
  comes from: `space`, `system` (Windows and PowerShell), `project` (loaded by a path from the
  project folder) or `outside`. Modules from `outside` also cause a warning in the output of the
  tests, because they exist only on this computer. The results of the tests do not change.

### Coverage

"Run in a Fresh Space with Coverage" in the Test Explorer also shows which commands of the module were executed. VS Code
marks them in the editor and lists the files in the view "Test Coverage".

- Counted are all `.ps1` and `.psm1` files in the folder of `powershell.module`, except tests. Without this
  setting the run stops.
- All versions of a run are added up. Code that only 5.1 needs counts as executed if the tests in 5.1 reach it.
- Tests must load the module by its name. If they load it by a path, they use the project folder and not the counted copy, and
  nothing seems to be executed.
- The run takes longer. Pester counts commands, not lines, so a line can be executed in part.

On the command line, use [`--coverage`](command-line.md#coverage).

## Profiles

A profile is a variant of the project, for example "only 5.1" or "with another version of a module". It
is a file beside `winspace.yaml` named `winspace.<name>.yaml` and contains **only the
differences**:

```yaml
# winspace.legacy.yaml
version: 1

tools:
  powershell: ["5.1"]

powershell:
  module:                 # no value: removed in this profile
  dependencies:
    Pester: "6.2.0"       # other version, all other modules stay
```

| In the profile | Effect |
| --- | --- |
| Entry under `tools`, `powershell`, `dependencies`, `repositories`, `env` or `tasks` | Added, or replaces the entry with the same name |
| List such as `tools.powershell`, `clean` or `setup` | Replaces the whole list |
| Entry of these groups without a value | Removed. It must exist in `winspace.yaml`. |
| `name`, `space` | Not allowed; they belong to the project |

- The name has up to 40 letters, digits, `_` and `-`.
- **Every profile has its own space.** Several can run side by side in one window. All of
  them work in the same project folder, which matters for [`clean`](#clean).
- One profile is **active**: commands and new terminals use it, and it starts with the
  project. VS Code remembers it for you; it is not stored in the project.
- **Switch Profile** (`Ctrl+Alt+W`) starts the other profile if necessary and shows its
  terminal. The previous space keeps running until you end it.
- Each profile has its own lock file, `winspace.<name>.lock`. Commit it too.

### View in the side bar

The WinSpace icon in the activity bar opens these lists:

| List | Content |
| --- | --- |
| Profiles in This Window | All profiles with their state, tools, modules and differences to `winspace.yaml` |
| Projects on This Computer | Projects that were opened with WinSpace; a click opens the folder |
| Templates | Your own configurations for other projects, and those of your company if it offers some |
| Spaces and Storage | All spaces of this computer and downloaded tools with their size, see [storage](#spaces-and-storage) |

The list of projects is a file on your computer, `projects.json` in the folder of
`winspace.root`. "Remove from List" does not touch the project.

### Help while writing

In `winspace.yaml` and in profiles, `Ctrl+Space` shows what fits at the cursor. Other
extensions are not needed.

| Where | Suggestions |
| --- | --- |
| Beginning of a line | Entries that are still missing, with an explanation |
| `tools.powershell` | `"5.1"` and the newest LTS version of PowerShell 7 |
| Name of a module | Matches from the PowerShell Gallery after two letters, added with the newest version |
| Version of a module | All finished versions, newest first |
| `powershell.module` | Module manifests of the project |
| `repository` | Names from `repositories` |
| Module in a profile | Modules of `winspace.yaml`, to change the version or to remove them |

Move the mouse over an entry to see its explanation, or over a module to see its newest
version. Entries that this version of WinSpace does not support yet are marked.

What you type as the name of a module is sent to the PowerShell Gallery as a search. For
modules with `path` or another `repository`, WinSpace does not ask the Gallery for versions.
If the extension "YAML" by Red Hat is installed, it shows the general entries and WinSpace
only adds versions and modules.

### Form or text

You can change `winspace.yaml` and profiles in two views and switch at any time:

- **Text** is the normal editor and opens by default.
- **Form** shows fields for name, automatic start, PowerShell versions, module, tests, system
  modules, modules, test matrix, repositories and variables. Open it with the button at the top right of the editor, with "Open Form" in the
  context menu of a profile, or with the command **WinSpace: Open Form**.

Both show the same file. The form stores nothing itself and changes only the lines concerned, so
comments stay. As in the text, nothing is saved until you press `Ctrl+S`, and `Ctrl+Z` undoes
a change. Input that would make the file invalid is not taken over; the reason appears below
the field.

In a profile, the form shows for every value whether it comes from `winspace.yaml` or differs.
"Reset" takes back the difference. Entries without a field, such as `setup`, are named at the
end of the form and can only be changed in the text.

### Managing modules

You can edit the file by hand or use the view. Both lead to the same `winspace.yaml`;
comments and the order of the file stay.

| Action | Where | Effect |
| --- | --- | --- |
| Add PowerShell Module | context menu of a profile | Searches the PowerShell Gallery, asks for the version, adds it. If the project has `repositories`, it first asks for the source; there you enter the name |
| Add PowerShell Module from Folder | context menu of a profile, or "Add from folder" in the form | Asks for the folder and takes name and version from the manifest |
| Change Version | module | Lists all finished versions, newest first. For a module from a folder, it takes the version that is there now |
| Remove Module | module | Removes it. In a profile, a module from `winspace.yaml` is only marked as removed. |
| Check for Newer Versions | context menu of a profile | Shows newer modules and the newest LTS version of PowerShell 7; you choose which ones to raise |

- New main versions, for example from 1.x to 2.x, are shown but not preselected.
- Checked are the versions in the file of this profile. Modules from a path or another
  repository are not looked up.
- If the file has unsaved changes, the new entry is added but not saved.
- An existing space keeps its state until you renew it.

### Trying a module in a terminal

In a PowerShell terminal of a space, this loads a module from the PowerShell Gallery at once:

```powershell
Install-SpaceModule InvokeBuild          # newest version
Install-SpaceModule InvokeBuild 5.14.0   # exact version
```

- It is there for all terminals of this space until the space ends. The lock file does not change, and
  the log says that the module is not configured. To keep it, add it to `winspace.yaml`.
- Modules that it needs come along. If it needs another version of a module that is already in the
  space, nothing is loaded and the message says why.
- With a list under `systemModules`, modules that it needs must be named there or under
  `dependencies`.
- Rules of the company count here too.

`Install-Module`, `Install-PSResource`, `Install-Script`, `Install-Package` and the matching `Update-` and
`Uninstall-` commands are **blocked in terminals and tests**, because they would change
modules of the computer. The message names the way that works instead. Tests can still replace them
with `Mock Install-Module`; in 5.1 that needs `PowerShellGet` under `dependencies`, because
Windows does not count it among its system modules. The block prevents accidents. It does not
apply to another PowerShell that your code starts.

### Spaces and storage

- **Spaces** from all windows of your user are listed with project, profile and size. "End This
  Space" also works for another window: WinSpace asks that window, which then closes its
  terminals and deletes the space. If it does not react, nothing is deleted.
- Spaces of [`winspace start`](command-line.md#several-calls-in-one-space) are marked with "command line" and can be ended in the same way.
- **Clean Up Spaces of Closed Windows** deletes what remained after a crash. This also happens
  at every start.
- **Downloads** can be deleted one by one or all together. They are loaded again when needed.
- The list is not updated by itself when something changes in another window; use "Refresh".

### Managing profiles and templates

The context menu of a profile or template offers **Duplicate**, **Rename** and **Delete**.

- The lock file of a profile goes along. Existing files are never overwritten.
- Renaming or deleting a profile ends its space first and closes its terminals.
- Delete moves the files to the recycle bin. If there is none, for example on some servers,
  nothing is deleted and a message says so. Through Remote-SSH, a tunnel or in a browser there is
  never one, see [Working on a server](remote.md).
- `winspace.yaml` itself ("default") cannot be renamed or deleted here, because all
  profiles build on it.

### Checking the system

**WinSpace: Check System** looks for reasons why spaces do not work on this computer and
names a solution for each: Windows version, folder and disk space, Windows PowerShell 5.1,
restrictions by administrators (language mode, execution policy), PowerShell Gallery and
GitHub. It changes no settings. To try it out, it creates an empty space and deletes it.

### Templates

"Save as Template" copies the file of a profile to `templates` in the folder of
`winspace.root`. "Use Template in This Project" copies it into a project: as `winspace.yaml`
if there is none, otherwise as a new profile. Existing files are never overwritten. Later
changes of a template do not affect projects.

Entries with the note "company" come from your [company](company-rules.md#templates). You can view and
use them. To change one, choose "Duplicate", which copies it to your own templates.

## Examples for typical projects

PowerShell module for both versions, as in the complete [example](../examples/powershell-module/README.md):

```yaml
version: 1
name: my-module
tools:
  powershell: ["5.1", "7.6.11"]
powershell:
  module: MyModule/MyModule.psd1
  tests: tests
  dependencies:
    Pester: "6.3.0"
```

Node application:

```yaml
version: 1
name: my-app
tools:
  node: "22.11.0"
clean: [node_modules]
setup:
  - npm ci
tasks:
  test: npm test
```

Python application:

```yaml
version: 1
name: my-tool
tools:
  python: "3.14.11"
clean: [.venv]
setup:
  - python -m venv .venv
  - python -m pip install -r requirements.txt
tasks:
  test: python -m pytest
```

## Settings in VS Code

They belong to a computer, not to a project, so a project cannot change them.

| Setting | Default | Effect | State |
| --- | --- | --- | --- |
| `winspace.root` | `%LOCALAPPDATA%\winspace` | Folder for spaces and downloaded archives. A change needs a reload of the window | available |
| `winspace.mirrors` | empty | Replacement addresses for downloads | planned |
| `winspace.allowHttpFor` | empty | Hosts that may be reached without HTTPS. A change needs a reload of the window | available |

| Command | Effect | State |
| --- | --- | --- |
| WinSpace: Show Log | Opens the log | available |
| WinSpace: Create winspace.yaml | Proposes a file for the project, see [creating the file](#creating-the-file) | available |
| WinSpace: Start Space | Creates the space if `autostart` is `false` | available |
| WinSpace: Renew Space (`Ctrl+Alt+R`) | Replaces the space with an empty one and opens its terminals again | available |
| WinSpace: End Space | Closes its terminals and deletes the space | available |
| WinSpace: Open Terminal | Asks for PowerShell 5.1, 7 or `cmd` | available |
| WinSpace: Switch Profile (`Ctrl+Alt+W`) | Makes another profile active and shows its terminal | available |
| WinSpace: Create Profile | Creates `winspace.<name>.yaml` | available |
| WinSpace: Save as Template, Use Template in This Project, Edit Template, View Template of the Company, Refresh Templates, Open Folder with Templates | See [templates](#templates) | available |
| WinSpace: Run Task | Starts an entry under [`tasks`](#tasks) in the space | available |
| WinSpace: Run Tests in Fresh Spaces | All Pester tests in all versions, see [tests](#tests-with-pester) | available |
| WinSpace: Add PowerShell Module, Add PowerShell Module from Folder, Check for Newer Versions | See [managing modules](#managing-modules) | available |
| WinSpace: Open Form, Open as Text | See [form or text](#form-or-text) | available |
| WinSpace: Check System | See [checking the system](#checking-the-system) | available |
| WinSpace: Clean Up Spaces of Closed Windows | See [storage](#spaces-and-storage) | available |
| WinSpace: Delete Stored Login | See [logins](#logins-for-repositories) | available |
| WinSpace: Delete Downloaded Archives | Frees disk space | available |

Without VS Code, for example on a CI server, use the [command line](command-line.md).

The extension [YAML](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml)
by Red Hat additionally offers completion and descriptions while you type. WinSpace
passes its schema on to it. The checks also work without it.

## Error messages

| Message | What to do |
| --- | --- |
| `Install-Module is blocked in a space ...` | See [trying a module in a terminal](#trying-a-module-in-a-terminal) |
| `winspace.lock does not match the configuration ...` | Only on the command line with `--locked`, see [CI](command-line.md#ci) |
| `... needs a login`, `... has refused the login` | Renew the space and enter it, see [logins](#logins-for-repositories) |
| `... both need ...` | Add the named module with its source under `powershell.dependencies` |
| `... comes from a folder and needs ...` | Add the named module under `powershell.dependencies`, with `path` if it is internal |
| `... has version ..., but winspace.yaml names ...` | Correct the version, or use "Update" in the form |
| `The folder ... does not exist` | Check `path`; it is relative to the project. For shares see [working on a server](remote.md) |
| `WinSpace supports only Pester 6 | Enter a version 6, for example `"6.3.0"`, and adapt the tests if necessary |
| `Tests need Pester. Add it to ...` | Add `Pester: "6.3.0"` under `powershell.dependencies` |
| `Tests loaded modules of this computer that do not belong to the space` | Something loads a module by its full path. Add it under `powershell.dependencies` and load it by its name |
| `PowerShell ... ended without a result` | A test probably called `exit`; look at the output of the run |
| `VS Code blocks servers that are not allowed yet` | See [servers for shares](#servers-for-shares) |
| `The templates of your company in ... cannot be read` | Spaces work without them. Check the network, see [templates](company-rules.md#templates) |
| `... is blocked by a rule of your company` | Remove the entry or ask the contact in the message. See [rules for companies](company-rules.md) |
| `This version of WinSpace does not support: ...` | Remove the entry for now, see the state of development above |
| `must be in quotes: "3.1"` | Write the version you mean in quotes, for example `"3.10.11"` |
| `must be an exact version such as ...` | Give all parts of the version |
| `Unknown entry "...". Did you mean "..."?` | Correct the name |
| `"powershell" needs a version under "tools.powershell"` | Add `tools: { powershell: ["5.1"] }` |
| `The repository "..." is not listed` | Add it under `powershell.repositories` or correct the name |
| `can have either "path" or "repository", not both` | Decide on one source |
| `Unknown placeholder` | Only `${project}` and `${space}` exist |
| `cannot be cleaned`, `was not cleaned` | See [clean](#clean) |
| `The setup command "..." failed with exit code ...` | Look at the output in the log and try the command in a terminal of the space, see [setup](#setup) |
| `A command must be on one line` | Use several entries, `&&` or a script |
| `... because another space works in this project` | End it, or use a profile with `clean: []`, see [clean](#clean) |

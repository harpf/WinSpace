# Technical plan

Status: complete. All decisions were accepted by the project owner, the first ones on 2026-12-25; later ones name their date.
Changes to a decision are recorded in this file. Work packages: [work-packages.md](work-packages.md).
Introduction with diagrams: [how-a-space-works.md](how-a-space-works.md).
Known problems and their solutions: [problems.md](problems.md).

Contents: [Scope](#1-scope-of-version-1) · [Platforms](#supported-platforms) · [Decisions](#2-decisions) ·
[Architecture](#3-architecture) · [Files on disk](#4-files-on-disk) ·
[Configuration](#5-configuration-winspaceyaml) · [Lock file](#6-lock-file-winspacelock) ·
[Lifecycle](#7-lifecycle) · [Environment](#8-environment-of-a-space) ·
[Tool modules](#9-tool-modules) · [VS Code](#10-vs-code-integration) ·
[Safety](#11-safety) · [Errors](#12-errors-and-logging) · [Testing](#13-testing) ·
[Build and release](#14-build-and-release) · [Risks](#15-risks) ·
[Milestones](#16-milestones) ·
[After version 1](#17-after-version-1-protection-for-agents-and-untrusted-code)

## 1. Scope of version 1

| Included | Later | Not planned |
| --- | --- | --- |
| VS Code extension, `winspace.yaml` | Protection for agents and untrusted code, see [section 17](#17-after-version-1-protection-for-agents-and-untrusted-code) | Security sandbox as the basis of a space |
| [Command line](command-line.md) for CI servers, scripts and agents | REST API, rights for several users, several servers; would be a product of its own | Spaces that keep changes without being asked to |
| Windows 11, Windows Server 2022 and 2025 | | Windows Server 2016 and older |
| Windows PowerShell 5.1 and PowerShell 7 | Go | Linux programs |
| Node, Python, Git, .NET SDK | Databases and other services | Registry isolation |
| Terminals, tasks, Pester in the Test Explorer | Custom tools by URL | GUI installers |

Version 1 is successful when a developer can clone a repository with a
`winspace.yaml`, open it on a Windows machine that has only VS Code, and get
working terminals and tests without installing anything else.

### Supported platforms

x64 only.

| System | Support | Tested |
| --- | --- | --- |
| Windows 11 | yes | by hand before a release |
| Windows Server 2025 and 2022, Desktop Experience | yes | on every pull request |
| Windows Server 2019 | may work, no promise | no; GitHub offers no runner for it |
| Windows Server 2016 | no | Microsoft ends support on 2027-01-12 |
| Server Core | expected to work through SSH or a tunnel, no promise | once by hand in M1, in the Server Core images for 2022 and 2025 with the VS Code server; not on a complete machine |
| Nano Server | no | no |

On a server WinSpace supports three ways of working:

| Way | VS Code window | Extension and spaces |
| --- | --- | --- |
| Directly on the server | server | server |
| Remote-SSH | client | server |
| Remote Tunnels | client or browser | server |

All three use the same code: the extension always runs where the project is. For a
tunnel, WinSpace needs no open port and no SSH server.

Microsoft's requirements page excludes Windows Server for VS Code. WinSpace is
tested there anyway, but problems in VS Code itself cannot be solved here.

Several users working at the same time on one Remote Desktop server, FSLogix
profiles and non-persistent desktops are not supported by VS Code either and are
outside the scope.

## 2. Decisions

| No. | Status | Decision | Reason |
| --- | --- | --- | --- |
| 1 | Changed | Terminals and tasks of a profile share one space. Several profiles can run side by side, each in its own space. Before 2026-12-25: one space per project. | A second terminal must see modules added in the first. Parallel profiles were requested by the project owner. |
| 2 | Accepted | Verified tool archives stay on disk. They are unpacked again for every space. Packages are always downloaded again. | Keeps the start fast without reusing changed files. |
| 3 | Accepted | Work happens in the project folder, not in a synced copy. Folders listed under `clean` are removed at every start. | VS Code has to find `node_modules` and `.venv`; syncing is error-prone. |
| 4 | Accepted | The extension is written in TypeScript. | The components need clear interfaces. |
| 5 | Changed | The command line `winspace` is part of version 1. It uses the same core as the extension and offers nothing that the extension does differently. Before 2026-12-27: no CLI in version 1. | Forgejo, ScriptRunner and agents need WinSpace without VS Code. The core does not depend on VS Code, so there is still one implementation. |
| 5a | Accepted | The command line needs Node on the computer and is a folder with one bundled file and the scripts. | A program of its own would contain Node and need a signature. Can be added later without changing the commands. |
| 5c | Accepted | CI runs name `--locked` themselves. WinSpace does not guess from variables such as `CI` that it runs on a CI server. | The same call behaves the same everywhere. |
| 5b | Accepted | Calling `winspace` counts as trust in the project. | There is nobody to ask on a CI server; `npm test` works the same way. |
| 6 | Accepted | PowerShell comes first, then Node and Python. | It is the original use case. |
| 7 | Accepted | Windows Server is supported beside Windows 11. | Requested by the project owner. |
| 7a | Accepted | Server versions are 2022 and 2025 with Desktop Experience, x64. | Both can be tested automatically and are supported until at least 2031. |
| 7b | Accepted | On servers, working directly, through Remote-SSH and through Remote Tunnels are equal. | Requested by the project owner. |
| 8 | Accepted | Tasks run in a pseudoterminal owned by WinSpace, not as normal VS Code process tasks. | VS Code merges its own environment into process tasks, so host variables would leak in. |
| 9 | Accepted | `winspace.yaml` accepts exact versions only. The generator fills in the newest ones, for PowerShell 7 the newest LTS version. | A project must not change without a commit. |
| 10 | Accepted | Messages are in English first; German follows through the VS Code localization files in M4. | The repository is English. |
| 11 | Accepted | One extension without telemetry. | No user data has to be handled. |
| 12 | Accepted | Start time targets, measured in M0: test space 5 s, session with PowerShell 7 15 s, archives already on disk. | Decides whether the fallback for decision 2 is needed. |
| 13 | Accepted | `powershell.systemModules` is either `all` or a list. With a list, only modules named in `winspace.yaml` are available. | Requested by the project owner. |
| 13a | Accepted | With a list, dependencies of modules must be named too. If one is missing, the start stops and offers to add it. | Otherwise modules would be available that nobody listed. |
| 14 | Accepted | PowerShell modules can come from a path or from any PowerShell repository, not only from the PowerShell Gallery. | Requested by the project owner. |
| 14a | Accepted | A module comes only from the source named for it. There is no fallback to the PowerShell Gallery. | A public package with the same name must not replace an internal one. |
| 14b | Changed | The extension keeps credentials in the secret storage of VS Code. The command line takes them from environment variables that the call names together with the address, and stores nothing. They are never in `winspace.yaml`. Before 2026-12-27: only the secret storage. | The file is committed. A CI server has no VS Code but secrets of its own. |
| 14c | Accepted | A module from a path is not pinned. Changed content with the same version causes a warning, not a stop. | Paths are meant for modules under development. |
| 15 | Changed | Protection for agents and untrusted code comes after version 1, as an option for each kind of computer, see section 17. Before 2026-12-27: only test runs in Windows Sandbox. | Requested by the project owner. Spaces must keep working without virtualization and admin rights. |
| 15a | Accepted | On Windows Server, an account with few rights comes first. MXC and Windows Sandbox are options for Windows 11. | The project owner works on a server, and Microsoft names only Windows 11 for both. |
| 16 | Accepted | A project can have profiles: `winspace.<name>.yaml` with only the differences to `winspace.yaml`. | Requested by the project owner. |
| 16a | Accepted | Each profile has its own lock file. It starts with the entries of `winspace.lock`. | Profiles use different versions at the same time and must not remove each other's entries. |
| 16b | Accepted | Personal templates and the list of known projects are on the computer. Templates are copied into a project, not linked. | A project must stay complete without the computer of one person. |
| 16c | Accepted | Templates of a company come from a folder that the rule `TemplateFolder` names. WinSpace only reads there and copies them like personal ones. | An administrator maintains them at one place; users cannot change them by mistake. |
| 17 | Accepted | Only the newest generation of Pester is supported, at the moment 6.x. Others are an error in `winspace.yaml`. A new version of WinSpace replaces the generation when a newer one appears. | Requested by the project owner. The exact version stays pinned (decision 9); the generator fills in the newest one. |
| 18 | Accepted | Administration and more functions in VS Code come before the remote package 1.13. | Requested by the project owner. |
| 18a | Accepted | Views, forms and dialogs only edit `winspace.yaml` and profiles. They store no settings of their own. | The files stay the only source and can be shared. |
| 18b | Accepted | A window never ends processes or deletes spaces of another running window. It asks it through a file in the space. | Only the owner knows what is running. |
| 18c | Accepted | Files of the user, that is profiles, their lock files and templates, are only deleted on request and only to the recycle bin. | A mistake can be undone. |
| 18d | Accepted | `winspace.yaml` can be changed as text and in a form. Text opens by default. | Requested by the project owner. |
| 18e | Accepted | An administrator can set rules in the registry, see [rules for companies](company-rules.md). Rules that cannot be read stop every start. | Requested by the project owner. |
| 19 | Accepted | GitHub keeps the 5 newest builds, releases and runs of each kind and runs of the last 14 days. A weekly workflow deletes the rest. | Requested by the project owner, to save storage. |
| 20 | Accepted | Order after M1: command line, coverage, test matrix, ending detached programs, then M2 with .NET, then the debugger. | Accepted by the project owner on 2026-12-27, after comparing the plan with a development concept. |
| 27 | Accepted | A space contains only the tools listed in `winspace.yaml`. WinSpace never requires, adds or suggests Node, Python or Git unless the project uses them. | Requested by the project owner on 2026-12-28: Node and Git are not always needed. |
| 26 | Accepted | Python comes as a ZIP file from python.org, Git as MinGit from GitHub. Python 3.11 is the oldest version. | Accepted by the project owner on 2026-12-28. Both have published checksums in SHA-256, see section 9. |
| 25 | Accepted | `clean` stops the start while another space works in the project. A profile with `clean: []` can run beside others. | Direction named in P23. Deleting could destroy the work of the other space; skipping it silently would break the promise of an empty start. |
| 24 | Accepted | `winspace start` creates a space for several calls. Only calls that name it use it. It ends on request or after 30 minutes without a call. A process in the background owns it and starts all programs. | Accepted by the project owner on 2026-12-27. Calls take about 1 s instead of 5 to 11 s. Programs started by the calls themselves could not join the guard, see P37. |
| 23 | Accepted | A hidden PowerShell 5.1 for each space, the guard, holds a job object and ends everything started in the space. | Accepted by the project owner on 2026-12-27. It is part of Windows, so nothing has to be built or signed. An own program would need less memory than its 85 to 90 MB. |
| 22 | Accepted | `powershell.testMatrix` lists versions of PowerShell and of modules; tests run with every combination. It never changes the space of terminals. | Accepted by the project owner on 2026-12-27. |
| 21 | Accepted | New tools start with supported versions: PowerShell 7.6 and .NET 10. Others can be configured but get no tests of their own. | Support for PowerShell 7.4, .NET 8 and .NET 9 ended on 2026-11-10. |

## 3. Architecture

```text
  VS Code layer (only part that imports "vscode")       Command line
  commands · status bar · terminals · tasks ·      check · test · run · exec
          Test Explorer · trust                                |
                    |                                          |
                 Session                          one space for each call
   one per profile in use, owns its space                      |
                    |__________________________________________|
                               |
        ___________|_________________|__________________
       |           |                 |                  |
     Config       Lock             Space              Runner
  read, check,  versions and    folders, env,     start, cancel,
   generate      checksums      safe delete       read results
                   |                 |
                 Store          Tool modules
          download, verify    powershell · node · python · git
```

The command line has no session, because each call creates its own space.

Dependencies point downwards only. Components receive paths, a logger, an
`AbortSignal` and an HTTP client as parameters, so tests can replace them.

### Core interfaces

Shortened; the files in `src/core/` are binding, see the [development guide](development.md#where-is-what).

```ts
// store.ts: something to download
interface Artifact {
  url: string;
  sha256?: string;       // from the lock file or the publisher
}

// space.ts: a tool in a space. Optional tools are listed in prepare.ts
interface ToolSetup {
  id: string;            // folder in "tools"
  archive?: { file: string };   // missing if the tool belongs to Windows
  environment(folder: string | undefined, paths: SpacePaths): { path: string[]; variables: Record<string, string> };
}

interface Space {
  readonly id: string;
  readonly kind: "session" | "test";
  readonly paths: SpacePaths;
  readonly env: Readonly<Record<string, string>>;
  track(pid: number): void;       // ends with the space
  dispose(): Promise<boolean>;    // ends processes, then deletes. False: files are still in use
}

// processes.ts: the only way to start a program, apart from terminals
function run(space: Space, command: Command, io?: ProcessIO): Promise<{ code: number }>;
```

### Session states

```text
none -> creating -> ready -> disposing -> none
           |          |
           v          v  (winspace.yaml changed)
        failed      outdated -> user renews -> disposing -> creating
```

Only one transition runs at a time. A renew during `creating` cancels it first.
An outdated space keeps working; WinSpace only offers to renew it.

## 4. Files on disk

```text
%LOCALAPPDATA%\winspace\
  archives\<sha256>.zip        verified downloads, shared by all projects
  spaces\<pid>-<id>\           one folder per space
    space.json                 owner process, project, profile, kind, creation time
    end-request                exists if another window asks to end the space
    project-use.json           project and its "clean" folders, for other spaces of the project
    requests\                  questions of Install-SpaceModule to the extension
    system\                    junctions to the listed modules of Windows, only with a list
    tools\<tool>\              unpacked for this space
    modules\                   PowerShell modules
    home\                      USERPROFILE, APPDATA, LOCALAPPDATA
    temp\                      TEMP, TMP
    cache\                     npm, pip and PowerShell analysis caches, packages of modules
    project\                   only in isolated test spaces
  trash\                       spaces being deleted
  templates\                   personal templates, never deleted by WinSpace
  projects.json                projects opened on this computer
```

- Paths stay short because Windows PowerShell 5.1 can fail beyond 260 characters.
- An archive is written to a temporary name and renamed after verification. A
  file under its final name is therefore complete; its checksum is checked again
  before every unpacking.
- A space is first moved to `trash`, then deleted. If deletion is interrupted,
  the next start finishes it.
- Unfinished downloads end in `.part` and are removed when their process has ended.
- A command removes archives. Nothing is removed automatically in version 1.

In the project: `winspace.yaml`, `winspace.lock` and the same pair for each profile, all
meant to be committed. WinSpace writes nothing else and does not touch `.vscode`.

## 5. Configuration: `winspace.yaml`

For users this is described in the [configuration reference](configuration.md).

```yaml
version: 1
name: my-project

space:
  autostart: true

tools:
  powershell: ["5.1", "7.6.11"]
  node: "22.11.0"
  python: "3.12.7"

powershell:
  module: MyModule/MyModule.psd1
  tests: tests
  systemModules: all        # or a list: [Dism, Microsoft.PowerShell.Archive]
  dependencies:
    Pester: "6.3.0"

clean:
  - node_modules
  - .venv

env:
  APP_ENV: dev

setup:
  - npm ci
  - python -m venv .venv
  - .venv\Scripts\python -m pip install -r requirements.txt

tasks:
  test: npm test
```

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `version` | `1` | required | Format version. Unknown values stop the start. |
| `name` | text | required | Letters, digits, `.`, `_`, `-` |
| `space.autostart` | true/false | `true` | Create the space when a trusted project opens |
| `tools.powershell` | list of versions | none | `"5.1"` and at most one exact 7.x version |
| `tools.node`, `.python`, `.git` | version | none | One exact version each |
| `powershell.module` | path | none | `.psd1` or `.psm1` that is loaded in terminals |
| `powershell.tests` | path | whole project | Where `*.Tests.ps1` files are searched |
| `powershell.systemModules` | `all` or list of names | `all` | Modules of Windows and PowerShell, see [below](#available-powershell-modules) |
| `powershell.repositories` | name: address | none | Further repositories, see [below](#sources-of-powershell-modules) |
| `powershell.dependencies` | name: version or source | none | Modules to load, see [below](#sources-of-powershell-modules) |
| `clean` | list of paths | none | Folders removed at every start, see [Safety](#11-safety) |
| `env` | name: text | none | Extra variables; may use `${project}` and `${space}` |
| `setup` | list of commands | none | Run in order in the project folder, stop at the first error |
| `tasks` | name: command | none | Offered as VS Code tasks |

Rules:

- `setup` and `tasks` run in `cmd.exe`, each entry on one line, with the code page for UTF-8 and without input.
- Versions must be quoted. YAML reads an unquoted `3.10` as the number 3.1, so
  numbers are rejected with a hint.
- Unknown fields are errors, because a typo would otherwise be ignored.
- Paths are relative and must stay inside the project. Sources of PowerShell
  modules and repositories are the exception: they are only read.
- Secrets do not belong in the file. Credentials for repositories are asked for.
- The JSON schema in `schema/` is the single source for validation and for
  completion in the editor.

### Available PowerShell modules

| Module | `systemModules: all` | `systemModules: [list]` |
| --- | --- | --- |
| The project's own module | yes | yes |
| Named under `dependencies` | yes | yes |
| Dependencies of those and `RequiredModules` | added automatically, recorded in the lock file | must be named, otherwise the start stops |
| System modules | all | only those in the list |
| Three core modules (`Microsoft.PowerShell.Management`, `.Utility`, `.Security`) | yes | yes, PowerShell does not work without them |
| Installed by the user or under `C:\Program Files` | no | no |

System modules are those in the module folders of Windows and of PowerShell itself.
Their version belongs to the system and cannot be chosen; the log lists it. A
listed module that no configured PowerShell version has stops the start with
`MODULE_NOT_AVAILABLE`; if only one version lacks it, the log says so. An empty
list is allowed.

How the list is enforced, tested on Windows Server 2022 and 2025 with 5.1 and 7:

- The space contains a folder with one junction per listed module of Windows. `PSModulePath`
  consists of this folder and the modules of the space.
- Modules that belong to PowerShell 7 itself are not unpacked if the list does not name them.
  So a second PowerShell 7 started from the space does not have them either. Only terminals
  keep PSReadLine, because PowerShell 7 loads it for the command line.
- 5.1 loads commands of system modules automatically even if they are not in
  `PSModulePath`. With a list, automatic loading is therefore switched off in 5.1
  and the listed modules and dependencies are loaded at the start. The project's
  own module is not loaded for tests; they import it by name.

Checks, for both settings:

- Before the space is ready, its module folder is compared with the lock file. A
  missing or additional module stops the start with `MODULES_DIFFER`.
- `Install-Module`, `Install-PSResource` and similar commands are blocked in
  terminals and tests, because they write to the real user profile.
  `Install-SpaceModule` works in terminals; the log marks such modules as not
  configured.
- The block is part of the lookup of commands in PowerShell. A replaced function would be
  overwritten as soon as PowerShellGet is loaded. Own functions and mocks keep working.
- `Install-SpaceModule` leaves a request in the space, and the extension loads the module. So the
  same resolver, checks and company rules apply as at the start.
- After a test run the log lists all loaded modules with version and path and warns
  about modules from outside the space and the system folders. Modules from the project folder,
  for example helpers of the tests, are listed without a warning. The list includes modules
  that a test has removed again, but not those of other processes that a test starts.

This prevents accidents, not intent: a script can load a module by its full path,
change `PSModulePath`, or start a new PowerShell process, see section 8 and P28 in the
[problem log](problems.md).

### Sources of PowerShell modules

```yaml
powershell:
  module: MyModule/MyModule.psd1
  repositories:
    company: https://pkgs.dev.azure.com/org/project/_packaging/feed/nuget/v3/index.json
    share: \\server\psrepository
  dependencies:
    Pester: "6.3.0"                 # PowerShell Gallery
    Company.Tools:                  # another repository
      version: "2.0.0"
      repository: company
    Company.Common:                 # folder or network share
      version: "1.4.0"
      path: ..\Company.Common
```

| Source | Address | Version 1 |
| --- | --- | --- |
| PowerShell Gallery | built in | yes |
| NuGet v2, for example NuGet.Server | web address without `index.json` | yes |
| NuGet v3, for example Azure Artifacts, GitHub Packages, Artifactory | address ending in `index.json` | yes |
| Folder or network share with `.nupkg` files | path | yes |
| Module folder | `path` of the dependency | yes |
| Container registries, for example Azure Container Registry | | later |

Repositories:

- `dependencies` still needs an exact version. It is downloaded directly from the
  given repository and its checksum is recorded in the lock file together with the
  address.
- Repositories registered on the computer are not used, because another computer
  may not have them. The generator can offer their addresses.
- Dependencies of a module are looked up in the same repository only. If one is not
  there, the start stops with `MODULE_NOT_LISTED` until it is named with its source. The same
  happens if modules from two repositories need the same module (14a).
- The place in the lock file is used only if it belongs to the repository: same host, or inside
  the folder. Otherwise the repository is asked again; the checksum still counts.
- Addresses must use HTTPS. Plain HTTP is possible only for hosts that the user
  allows in a machine setting.

Paths:

- Allowed are relative paths, absolute paths and network shares. The path contains
  the module's manifest directly or in a subfolder named after the version.
- `ModuleVersion` in the manifest must match `version`, otherwise the start stops.
- The module is copied into the space. The source is never changed or locked.
- The lock file records version and content checksum. See decision 14c.
- What such a module needs must be named or belong to Windows or PowerShell. It is never looked
  up in the Gallery, because its name can be internal (14a).
- The rule `AllowModulesFromPath` of a company can forbid this source.

Credentials:

- If a repository answers that a login is required, WinSpace asks for user name and
  token and shows the full address. The answer is kept in the secret storage of
  VS Code for exactly this address and is sent nowhere else, including redirects to
  other hosts.
- Credentials never reach the space, its environment, the lock file or the log.
- Shares use the Windows login. Through SSH or a tunnel, access to a second server
  can fail for that reason; the message says so.

### Profiles

`winspace.<name>.yaml` follows the same schema without `name` and `space`. It is merged
before the rules are checked: entries of groups one by one, lists and single values as a
whole, and an entry without a value is removed. A module with its source counts as one
entry. Errors that arise only from the combination say so and point into the profile. The
schema for the editor is derived from `winspace.schema.json` when the extension is built.

### Generator

The command "Create winspace.yaml" looks at the project and proposes a file. It
never overwrites an existing one.

| Found | Result |
| --- | --- |
| Module manifest `*.psd1` with `ModuleVersion` | both PowerShell versions, `module`, Pester |
| `package.json` | Node; `npm ci` with a lock file, otherwise `npm install`; `clean: node_modules` |
| `requirements.txt` or `pyproject.toml` | Python, virtual environment, `clean: .venv` |
| nothing | asks for the tools; can create a module skeleton |

The newest LTS version of PowerShell comes from `aka.ms/pwsh-buildinfo-lts`, which PowerShell
itself uses for update notifications, the one of Pester from the PowerShell Gallery. Both
are only a proposal in the file; checksums are verified when the tools are loaded. Without
an answer, versions built into WinSpace are used.

## 6. Lock file: `winspace.lock`

JSON, written by WinSpace, sorted by name so that changes stay readable.

```json
{
  "version": 1,
  "tools": {
    "node": { "version": "22.11.0", "url": "https://...", "sha256": "..." }
  },
  "powershellModules": {
    "Pester": { "version": "6.3.0", "repository": "https://...", "url": "https://...", "sha256": "..." },
    "Company.Common": { "version": "1.4.0", "path": "..\\Company.Common", "sha256": "..." }
  }
}
```

- An entry that matches `winspace.yaml` is used as it is. A missing or outdated
  entry is resolved again and written. Unused entries are removed.
- `powershellModules` includes modules from `RequiredModules` and their own
  dependencies. The lowest version that fits everybody is taken, which gives the same
  result every time. Without any limit it is the newest one. A version in the lock file
  stays as long as it fits. Direct entries in `winspace.yaml` win.
- A module entry fits only if version and repository are the same. Another repository
  in `winspace.yaml` is therefore asked again.
- On the command line, `--locked` stops the start instead of resolving anything. The file is then never written.
- A lock file that cannot be read stops the start. It is not replaced silently,
  because then every checksum would be lost.
- If a download does not match the checksum, the start stops. There is no option
  to continue.
- Without a published checksum, the first download defines the entry. This
  protects against later changes, not against a bad first download.
- `testMatrix` contains for each combination only the entries that differ from the common ones. Combinations with
  exactly the versions of terminals have none. Entries of combinations that no longer exist are removed.
- npm and pip packages are not listed. Their own lock files are responsible.

## 7. Lifecycle

### Session

1. Check workspace trust. Without it nothing is read or run.
2. Remove spaces whose owner process has ended.
3. Read and validate `winspace.yaml`.
4. Resolve the listed tools: address and checksum from the lock file, otherwise from the publisher.
5. Download missing archives, one after the other, and verify all of them.
6. Create the space, start its guard and unpack the tools.
7. Remove the `clean` folders.
8. Load PowerShell modules, then run `setup`.
9. Write `winspace.lock` if something is new, mark the space as ready and offer terminals.

Steps 1 to 6 do not change the project. Each step can
be cancelled. After a failure or a cancel the space is deleted and the message
names the step.

**Renew** ends all processes of the space, deletes it and starts at step 3.

Ending a process also ends what it started. The guard of the space (decision 23) covers programs that have lost
their parent: it is told the ID of the first process of every terminal, task and test run and adds it to a job object.
Windows ends the job with the guard, also if VS Code crashes. Limits are in P20 of the [problem log](problems.md).

**Close** ends all processes and moves the space to `trash`. VS Code allows only
a short time for this, so the next start may finish the deletion.

### PowerShell test run

Every run gets its own space for each PowerShell version. It contains a copy of
the module and its dependencies, but no other tools and no `setup`. Runs of the
two versions follow one another, because tests may write to the project folder.

The modules are the same ones as in a session of the profile. A test run adds missing
entries to the lock file but removes none. Pester must be named in the configuration;
only generation 6 is supported (decision 17).

### Isolated tests for other tools (M3)

The project is copied once into the test space, without `.git`, `clean` folders
and files ignored by Git. `setup` runs in the copy, then the task `test`. Nothing
is copied back.

### Kept space of the command line

`winspace start` runs steps 2 to 9 in a process in the background, the keeper, and returns the ID. Calls with `--space` send
their request, input and secret through a named pipe. The keeper starts the program as part of the space and returns output and exit
code. If the connection ends, it ends the program. Other windows end the space as any other, through a file in it.

### Several windows

VS Code opens a folder in one window only, so a profile has at most one session.
Other profiles, another editor such as VSCodium and the command line can have further spaces of the same project.

In step 7, each space of a session leaves a note in its folder: the project, its `clean` folders and whether it is
still preparing, which includes `setup`. It does this under a lock, a named pipe that Windows removes with its process. The lock is held only for a moment.

- If another space is still removing folders or running `setup` in this project, the start waits.
- If this space wants to clean and another one uses the project, the start waits 8 seconds, because a reloaded window may
  still be ending its old space. Then it stops with `CLEAN_REFUSED` (decision 25).
- Projects inside each other count only if a `clean` folder touches the other one. Test runs leave no note.

## 8. Environment of a space

The environment is built from scratch instead of filtering the host's.

| Group | Content |
| --- | --- |
| Taken from Windows | A fixed list such as `SystemRoot`, `ComSpec`, `PATHEXT`, `ProgramFiles`, `USERNAME`, processor variables |
| Taken from the user | Proxy variables only |
| Redirected | `USERPROFILE`, `HOME`, `HOMEDRIVE`, `HOMEPATH`, `APPDATA`, `LOCALAPPDATA`, `TEMP`, `TMP` |
| Caches | `npm_config_cache`, `npm_config_prefix`, `PIP_CACHE_DIR`, `PSModuleAnalysisCachePath` |
| `PATH` | `.venv\Scripts`, `node_modules\.bin`, tools of the space, Windows folders (`System32`, `Wbem`, `WindowsPowerShell\v1.0`, `OpenSSH`) |
| Own variables | `WINSPACE`, `WINSPACE_PROJECT`, then `env` from the configuration |

If a variable of `env` has the same name as another one, `env` wins. Windows does not
distinguish upper and lower case in names, so `Path` replaces `PATH`.

PowerShell adds user and system module folders while it starts. `PSModulePath` is
set in the environment, which is enough for 5.1 and its child processes, and again by a
script inside the process, which 7 needs. In 5.1 the script first loads two core
modules by path; otherwise the empty cache delays the start by 13 s or more, see
[measurements](measurements.md).

Known gaps, to be documented for users:

- `[Environment]::GetFolderPath('UserProfile')` returns the real profile folder.
  Documents, `AppData` and desktop are redirected, see P10 in the
  [problem log](problems.md).
- A second PowerShell 7 started from a space also sees
  `C:\Program Files\PowerShell\Modules`, see P01.
- Registry, services, `C:\ProgramData` and credentials are shared.
- Other extensions, for example for Python or PowerShell, run outside the space
  with the host's environment.

## 9. Tool modules

| Tool | Source | Checksum |
| --- | --- | --- |
| Windows PowerShell 5.1 | part of Windows, exact version is logged | none |
| PowerShell 7 | ZIP from the GitHub release | `hashes.sha256` of the release |
| Node | ZIP from nodejs.org | `SHASUMS256.txt` |
| Python, from 3.11 | `python-<version>-amd64.zip` from python.org | SHA-256 in `index-windows.json` and the lists that it names |
| Git | MinGit ZIP from the GitHub release | SHA-256 that GitHub calculates; for older releases the table in the release notes. If both exist, they must match |
| PowerShell modules | PowerShell Gallery, other repositories, paths | none, the first download defines the entry; examined in 1.18, see P08 |

Where nothing better is found, the rule for missing checksums from section 6
applies. All sources can be redirected to internal mirrors by [rules of a company](company-rules.md#mirrors); a machine setting for it follows in 2.9.

- **PowerShell:** modules are downloaded directly, not with `Install-Module`,
  because that writes to the real user profile. In terminals `Install-Module` is
  replaced by a hint to `Install-SpaceModule`.
- **Checksums of Python and Git:** tried on 2026-12-27 with 3.12.10, 3.14.11, 2.47.1 and 2.56.1.windows.2 on both servers. The
  list and the files of Python come from the same server, so whoever controls it can change both. Its signature is not
  checked. GitHub allows 60 questions per hour without a login; the lock file keeps the answer.
- **Python:** the ZIP file needs no installer or registry entry. Versions before 3.11 have no checksum in the list and are
  refused; a version that does not exist for Windows is answered with the newest one of its line. Packages
  belong in `.venv`; installing into the tool folder is blocked with `PIP_REQUIRE_VIRTUALENV`. `setup` and tasks set
  `PYTHONIOENCODING`, because Python ignores the code page for output into a pipe.
- **Git:** only its folder `cmd` is in `PATH`, because `find` and `sort` of the Unix programs would replace those of Windows. After
  unpacking, WinSpace removes the lines from `etc/gitconfig` that include the settings of a Git installed on the computer (P41). `setup` and tasks set
  `GIT_TERMINAL_PROMPT=0` and `GCM_INTERACTIVE=never` unless `env` names them, because nobody can answer there.
- **Node:** global packages go into the space and come first in `PATH`, so that a newer `npm` among them is used. The user's
  `.npmrc` stays outside, see P39.

## 10. VS Code integration

| Command | Effect |
| --- | --- |
| WinSpace: Create winspace.yaml | Runs the generator |
| WinSpace: Start Space | Creates the session space if autostart is off |
| WinSpace: Renew Space | Replaces it with an empty one (`Ctrl+Alt+R`) |
| WinSpace: End Space | Closes its terminals and deletes it |
| WinSpace: Switch Profile | Changes the active profile and shows its terminal (`Ctrl+Alt+W`) |
| WinSpace: Open Terminal | Asks for the shell: PowerShell 5.1, 7 or `cmd` |
| WinSpace: Run Task | Starts an entry under `tasks` in the space |
| WinSpace: Run Tests in Fresh Spaces | All Pester tests in all versions |
| WinSpace: Show Log | Opens the output channel |
| WinSpace: Delete Downloaded Archives | Frees disk space |

The commands for profiles, templates, modules and storage are in the [configuration reference](configuration.md#settings-in-vs-code).

| Setting (machine scope) | Default | Meaning |
| --- | --- | --- |
| `winspace.root` | `%LOCALAPPDATA%\winspace` | Location of spaces and archives |
| `winspace.mirrors` | empty | Replacement addresses per source; planned in 2.9 |
| `winspace.allowHttpFor` | empty | Hosts that may be reached without HTTPS |

- **View:** profiles of the window, known projects and templates in an own side bar.
- **Status bar:** shows the state of the active profile; a click opens the menu.
- **Terminals:** created with `strictEnv: true`, so nothing from the host is added.
  WinSpace also offers a terminal profile. In 5.1 they load the PSReadLine 2.0.0 of
  Windows, see P22 in the [problem log](problems.md). Renewing opens them again.
- **Tasks:** provided from `tasks`, run in a pseudoterminal (decision 8). A change of them does not make the space outdated. The
  output goes through a pipe, so `FORCE_COLOR` and `CLICOLOR_FORCE` ask programs for colors. Programs
  that need a real console, such as interactive menus, belong in a terminal.
- **Test Explorer:** PowerShell version, file, test. A single test runs its file.
- **Remote-SSH and Remote Tunnels:** the extension declares `extensionKind: ["workspace"]` and therefore
  runs on the server. Paths, archives and settings belong to the server. A lost
  connection must not delete the space while VS Code can still reconnect. Nothing
  may need a window on the server, because the client can be a browser. VS Code gives up
  a connection after 3 hours; then the space ends too. See [Working on a server](remote.md).
- **Virtual and untrusted workspaces:** not supported, declared in `package.json`.
- **Several folders in one window:** each folder with a `winspace.yaml` has its own
  session.

## 11. Safety

WinSpace is not a security sandbox. Programs run with the rights of the user.

**Running code.** `setup`, `tasks`, modules and tests run only in a trusted
workspace. A project cannot set mirrors, because those are machine settings.

The [command line](command-line.md) does not ask (decision 5b). It reads the rules of the company and
refuses what they forbid, exactly as the extension does.

**Downloads.** HTTPS only, except for mirrors and hosts the user allows. Entries in
archives that lead outside the target folder or are links are rejected. So are names
that Windows treats as equal or cannot store. All names are checked before the first
file is written. A redirect must not lead from HTTPS to HTTP.

**Deleting.** All deletions go through one function with these rules:

- A space is deleted only below `spaces` or `trash`, and only if its name has the
  expected form.
- A space whose owner still runs is only deleted by that owner.
- A `clean` entry is deleted only if it is a relative path inside the project,
  Git ignores it, and it contains no tracked files. Otherwise the start stops.
  The same applies if the project is not a Git repository or Git is not found. Git of the computer is asked first, then
  the one of the space.
- The project folder itself and `.git` can never be `clean` entries. Names that Windows
  could understand differently are refused too: trailing dots or spaces, wildcards and
  short names such as `GIT~1`.
- All `clean` entries are checked before the first one is deleted.
- `spaces`, `trash` and `archives` must be real folders. If one is a link, nothing is deleted.
- Links and junctions are removed, never followed. This is also checked for the
  folders above an entry.

**Execution policy.** Set to `RemoteSigned` for the started process only. Group
policies take precedence and are not worked around.

## 12. Errors and logging

Messages say what failed, why, and what to do. Every error has a stable code for
the documentation and for tests.

| Code | Case | Reaction |
| --- | --- | --- |
| `CONFIG_INVALID` | YAML or schema error | Mark the line in the editor |
| `NOT_SUPPORTED` | Valid setting that this version cannot carry out yet | Name it, do not start |
| `FILE_EXISTS` | A profile or template would overwrite a file | Stop, name the file |
| `TOOL_NOT_AVAILABLE` | Windows PowerShell 5.1 is missing | Explain that this Windows version does not contain it |
| `MODULE_NOT_AVAILABLE` | A listed system module does not exist here | Name the module and where it usually comes from |
| `MODULE_NOT_LISTED` | A dependency is missing in the configuration | Name it with its version, offer to add it |
| `MODULES_DIFFER` | The module folder is not what the lock file names | Name missing and additional modules |
| `MODULE_VERSION_MISMATCH` | Folder contains another version than configured | Show both versions |
| `TEMPLATE_UNAVAILABLE` | Folder with templates of the company cannot be read | Show the reason; spaces start without it |
| `REPOSITORY_LOGIN` | Login missing or rejected | Ask again, offer to delete the stored login |
| `DOWNLOAD_FAILED` | Network, proxy, HTTP error | Retry twice, then stop |
| `VERSION_NOT_FOUND` | Tool or module does not exist in this version | Name version, source and who needs it |
| `MODULE_INVALID` | Package or manifest cannot be used | Name the reason |
| `MODULE_CONFLICT` | Modules need versions that exclude each other | Name all of them and their demands |
| `ARCHIVE_INVALID` | Archive is damaged or contains forbidden names | Stop, name the entry |
| `LOCK_INVALID` | Lock file is damaged or from a newer version | Stop, explain how to restore it |
| `LOCK_OUTDATED` | Only the lock file may be used (`--locked`), but it lacks something | Name it and both versions, load nothing |
| `CHECKSUM_MISMATCH` | Download was changed | Stop, delete the file |
| `CLEAN_REFUSED` | A deletion rule is not met | Stop, name the folder and the rule |
| `SETUP_FAILED` | A command returned an error | Show command, exit code, output |
| `TEST_RUN_FAILED` | Pester does not start or gives no result | Show the reason and the output |
| `BLOCKED_BY_COMPANY` | A rule of the company forbids a module or version | Name it and the contact |
| `RULES_INVALID` | Rules of the company cannot be read or understood | Name the rule, start no space |
| `BLOCKED_BY_POLICY` | AppLocker, execution policy; planned, not built yet | Name the blocked file |
| `DELETE_REFUSED` | A rule for deleting spaces is not met | Stop, delete nothing |
| `SPACE_NOT_FOUND` | A call names a kept space that does not exist or has ended | Name it, exit code 125 |
| `SPACE_BUSY` | Files are still in use | Retry, then leave it in `trash` |

The log lists versions, the duration of each step and all commands. It never
contains values of `env` or of proxy variables, or credentials.

## 13. Testing

| Level | Content | Runs on |
| --- | --- | --- |
| Unit | Schema, lock rules, version ranges, environment, deletion rules | Server 2022 and 2025, Linux |
| Component | Store and spaces with a local server and small archives | Server 2022 and 2025 |
| Tool | Real downloads and real PowerShell 5.1, 7, Node, Python | Server 2022 and 2025, nightly and before a release |
| Command line | The bundled folder with the sample project, started as users start it: results, exit codes, JSON, JUnit | Server 2022 and 2025, nightly |
| Integration | Extension in a real VS Code: start, renew, terminal, tests, close | Server 2022 and 2025 |
| Remote | VS Code server with a browser and a connection that can be cut: reconnect, reload, close, connection that never comes back, crash | Server 2022 and 2025 |
| Manual | Fresh Windows 11; Server 2022 and 2025 directly, through SSH and through a tunnel; [open manual tests](manual-tests.md) | before a release |

Workflows name `windows-2022` and `windows-2025` instead of `windows-latest`, so a
change at GitHub does not silently change the matrix. The runners are servers:
Windows 11 x64 is the system that needs manual tests.

Cases that must always be covered:

- A second run finds nothing from the first: files, modules, variables, caches.
- Host variables and user modules are not visible. Decoy modules in the user profile
  and under `C:\Program Files` prove this.
- A module is installed on the computer as v1 and configured as v2: the space finds
  and loads only v2, and the computer keeps v1.
- Every kind of source delivers the configured version, also with a login. A package
  with the same name in the PowerShell Gallery is not used instead.
- With a list, no other system module can be called or imported, in 5.1 and 7.
- Deletion never leaves the allowed folders: links, `..`, tracked files.
- Changed download, broken archive, no network, cancel in every step.
- VS Code was killed: the next start cleans up, foreign folders stay.
- Paths with spaces, umlauts and long names.
- Both PowerShell versions give the same result for the sample module.

## 14. Build and release

- **Tools:** TypeScript in strict mode, esbuild for one bundled file, ESLint, the
  VS Code test tools. Runtime dependencies: a YAML parser, a schema validator and
  a ZIP reader. Anything further needs a reason in the pull request.
- **Pull requests:** build, lint, unit, component and integration tests on Windows;
  the VSIX is attached to the run.
- **Nightly:** tool tests against the real sources, because these can change
  without a commit here.
- **Releases:** a tag builds the VSIX and attaches it to a GitHub release with its
  checksum. Publishing in the Marketplace is a separate, manually approved step.
- **Versions:** semantic versioning, `0.x` until M4. `version` in `winspace.yaml`
  only changes if old files can no longer be read.
- **Licenses:** MIT. A notice file lists bundled libraries. Tools are downloaded
  from their publishers and not shipped.

```text
extension/
  src/core/          config, lock, store, space, runner, tools
  src/cli/           command line
  src/vscode/        commands, terminals, tasks, tests
  scripts/           PowerShell scripts that run in a space
  test/
schema/winspace.schema.json
examples/            powershell-module, node-app, python-app
docs/
.github/workflows/   ci.yml, nightly.yml, cleanup.yml; release.yml follows in 4.5
```

## 15. Risks

| Risk | Effect | Response |
| --- | --- | --- |
| The prototypes never ran on Windows | Basic assumptions may be wrong | M0 comes before any new feature |
| Unpacking and antivirus scans slow the start | Users turn WinSpace off | Measure in M0; fall back to a shared read-only tool folder |
| Windows PowerShell 5.1 disappears from later Windows versions | Projects for 5.1 cannot run there | It stays in Windows 11 26H2 and Server 2025; clear error elsewhere |
| Tests on a shared server change registry or services | Other users are affected | Document: use development servers, never production |
| Servers without internet access | Tools cannot be loaded | Mirrors (2.9) and a proxy; clear message |
| A repository differs from the NuGet protocol or its login | Modules cannot be loaded | Test with a local v2 and v3 server; real services as far as accounts exist |
| Remote connections behave differently from a local window | Spaces are lost or stay behind | Check early in M0, own package in M1 |
| AppLocker blocks programs in `%LOCALAPPDATA%` | Unusable in some companies | `winspace.root` can point elsewhere; clear message |
| Files in use prevent deletion | Leftovers, failed renew | End processes first, move to `trash`, finish later |
| Child processes see user modules | Tests are less isolated | Examine in M1, document the rest |
| A source changes its layout or address | New projects cannot start | Nightly tests, mirrors, lock file keeps addresses |
| The PowerShell debugger cannot be connected | Less convenient work | Examine first in M3; breakpoints in the terminal remain |
| `clean` deletes something important | Loss of data | Rules in section 11, tests before use |

## 16. Milestones

| Milestone | Done when |
| --- | --- |
| M0 Proof | The existing prototype passes in GitHub Actions on Windows Server 2022 and 2025 with 5.1 and 7, and the start time is measured |
| M1 Core | PowerShell projects run entirely from `winspace.yaml`, in VS Code and on the command line |
| M2 Tools | Node, Python, Git and .NET work, including `clean` and `setup` |
| M3 Comfort | The debugger is connected and isolated tests cover Node and Python |
| M4 Release | Documentation and the VSIX are published |

A milestone starts only when the one before it is done. If M0 misses the start
time targets, decision 2 is reviewed before M1.

## 17. After version 1: protection for agents and untrusted code

Not part of M0 to M4. Nothing is built for it before version 1 is released, and no
other part may depend on it. How it fits into the work with WinSpace is shown in
[How a space works](how-a-space-works.md#extended-flow).

**Purpose:** a space keeps the computer clean but does not protect it, see P09 in the
[problem log](problems.md). Agents and code of others need a limit that Windows itself enforces.
WinSpace does not write its own sandbox. It creates the space inside a protection that Windows offers.

| Protection | Where | For | Needs |
| --- | --- | --- | --- |
| None, as today | everywhere | own code | nothing |
| Account with few rights | Windows Server, also Windows 11 | agents with limited rights | an administrator once |
| Virtual machine through vCenter | Windows Server on VMware | code of others | rights in vCenter |
| [MXC](https://github.com/microsoft/mxc) (Microsoft Execution Containers) | Windows 11 | agents with access to chosen folders and addresses | Windows 11 24H2 or later |
| Windows Sandbox | Windows 11, not Home | code of others | an administrator once |

Only programs that WinSpace starts are protected. An agent that runs in VS Code itself stays outside.

### Account with few rights

- A local account runs everything in the space. It can write to the project and the space and
  nowhere else.
- An administrator creates it once. WinSpace explains the steps but never works with admin rights.
- **To be examined:** how a normal user starts a program in this account without storing its password, whether 5.1
  and 7 work in it, how the network can be limited, and what other files on a typical server such an account can read.
- It is weaker than a virtual machine: kernel, services and everything readable by all users stay shared.

### Virtual machine through vCenter

Considered only if there is a concrete need. The machine starts from a snapshot, WinSpace runs in it
through the command line, and the machine is reset afterwards.

### MXC

- Microsoft's [list of versions](https://github.com/microsoft/mxc/blob/main/docs/backends/process-container/os-version-support.md)
  names only Windows 11, for 24H2 from build 26100.9278. It does not mention Windows Server.
- The [package for Node](https://www.npmjs.com/package/@microsoft/mxc-sdk) needs Node 24.21 or later on Windows. Older
  versions of VS Code contain an older one, so WinSpace would start a separate program.
- There are open reports about PowerShell in it, for example a
  [wrong current folder](https://github.com/microsoft/mxc/issues/825).
- **To be examined:** whether 5.1, 7 and Pester work, how long the start takes, and what is really blocked. This
  needs a computer with Windows 11, because the automatic tests run on servers.

### Windows Sandbox

1. WinSpace starts the sandbox with the `wsb` command line tool. The project and the
   verified archives are shared read-only, a result folder is writable.
2. Inside, a normal space is created from the same `winspace.yaml` and the tests run.
3. WinSpace reads the result and closes the sandbox.

**Known limits**, from Microsoft's documentation:

- Windows 11 Pro, Enterprise or Education from version 24H2 for the `wsb` tool. Home
  is not supported, and the documentation does not name Windows Server.
- Only one sandbox runs at a time, so 5.1 and 7 are tested one after the other.
- The Windows feature must be switched on once with admin rights. WinSpace explains
  this but does not do it.
- In a virtual machine, nested virtualization is needed.

**To be examined first:**

- How long start, setup and a test run take.
- Whether output can be shown while the tests run, or only the result at the end.
- Whether it works when VS Code is connected through Remote-SSH or a tunnel.
- What is shared: the project must not be writable, and credentials for
  repositories must not enter the sandbox. Modules are therefore downloaded outside.
- Whether the network is switched off by default.

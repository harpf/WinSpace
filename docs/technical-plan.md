# Technical plan

Status: accepted on 2026-12-25. Changes to a decision are recorded in this file.

## Scope of version 1

| Included | Later | Not planned |
| --- | --- | --- |
| VS Code extension, `winspace.yaml` | Command line tool | Security sandbox |
| Windows PowerShell 5.1 and PowerShell 7 | Go | Linux programs |
| Node, Python, Git | Databases and other services | Registry isolation |
| Terminals, tasks, Pester in the Test Explorer | | |

## Decisions

| No. | Decision | Reason |
| --- | --- | --- |
| 1 | Terminals and tasks share one space per session. | A second terminal must see modules added in the first. |
| 2 | Verified tool archives stay on disk. They are unpacked again for every space. Packages are always downloaded again. | Keeps the start fast without reusing changed files. |
| 3 | Work happens in the project folder, not in a synced copy. Folders listed under `clean` are removed at every start. | VS Code has to find `node_modules` and `.venv`; syncing is error-prone. |
| 4 | The extension is written in TypeScript. | The components need clear interfaces. |
| 5 | Version 1 has no CLI. The Go prototype `modenv` is only a reference. | One implementation to maintain. |
| 6 | PowerShell comes first, then Node and Python. | It is the original use case. |

## Components

| Component | Responsibility |
| --- | --- |
| Config | Read and validate `winspace.yaml`, generate it for a project |
| Lock | Exact versions, URLs and checksums in `winspace.lock` |
| Store | Download, verify and keep tool archives |
| Space | Create folders, build the environment, delete safely |
| Tool modules | One interface per tool: resolve, fetch, set up |
| Runner | Start and cancel processes, read results |
| VS Code | Commands, terminals, tasks, tests |

Only the VS Code component imports `vscode`. The rest can be tested without an
editor and reused by a later CLI.

## Lifecycle

1. **Open:** check workspace trust, read `winspace.yaml`, create a new space.
2. **Set up:** unpack tools, download packages, run the setup commands.
3. **Work:** terminals and tasks use the session's space. A command replaces it
   with an empty one.
4. **Test:** every Pester run gets its own space, deleted afterwards.
5. **Close:** delete the space. The next start removes leftovers of a crash.

## Configuration draft

```yaml
version: 1
name: my-project

space:
  autostart: true

tools:
  powershell: ["5.1", "7.5.4"]
  node: "22.11.0"
  python: "3.12.7"

powershell:
  module: MyModule/MyModule.psd1
  dependencies:
    Pester: "5.7.1"

clean:
  - node_modules
  - .venv

env:
  APP_ENV: dev

setup:
  - npm ci

tasks:
  test: npm test

vscode:
  extensions:
    - ms-vscode.powershell
```

- Tool versions must be quoted. YAML reads an unquoted `3.10` as the number 3.1,
  so the schema rejects numbers.
- There is no switch to reuse a space. A space is always empty at the start.

## Safety rules for deleting

- A space is deleted only inside the WinSpace folder for spaces.
- A `clean` entry is deleted only if it is a relative path inside the project,
  Git ignores it, and it contains no tracked files. Otherwise the start stops
  with an error. The same applies if the project is not a Git repository.
- Links are removed, never followed.

## Isolated test runs

A test run that needs a clean project gets a one-time copy of the project in its
own space. Nothing is copied back. Version 1 uses this for the PowerShell module
under test; Node and Python follow in M3.

## Risks

| Risk | Response |
| --- | --- |
| The prototypes never ran on Windows | M0 comes before any new feature |
| Unpacking and antivirus scans slow the start | Measure in M0; fall back to a shared read-only tool folder |
| AppLocker, execution policy or a proxy block tools | Test early, report the cause clearly |
| Windows PowerShell 5.1 belongs to Windows and cannot be pinned | Print its exact version in the log |
| New PowerShell processes add user module folders again | Document it; look for a fix in M1 |

## Milestones

| Milestone | Done when |
| --- | --- |
| M0 Proof | The existing prototype passes in GitHub Actions on Windows with 5.1 and 7, and the start time is measured |
| M1 Core | PowerShell projects run entirely from `winspace.yaml` |
| M2 Tools | Node, Python and Git work, including the lock file |
| M3 Comfort | The debugger is connected and isolated tests cover Node and Python |
| M4 Release | Documentation and the VSIX are published |

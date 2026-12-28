# Changelog

What each version added. There is no release yet; versions are builds of `main`, see [Getting started](docs/getting-started.md#install).
Numbers in brackets are [work packages](docs/work-packages.md).

## Tools (M2), since 2026-12-28

- **0.32.0** Git as an optional tool, rule `GitMirror`; `clean` works without Git on the computer if the project lists it (2.7). A failed start no longer blocks others of the project (P42), and cancelling while tools are unpacked no longer hangs (P43).
- **0.31.0** Python from 3.11 as an optional tool, `examples/python-app`, rule `PythonMirror` (2.6). Getting started, solving problems, this changelog.
- **0.30.0** Node as an optional tool, `examples/node-app`, rule `NodeMirror` (2.5).
- **0.29.0** `tasks` run in the space, from VS Code and its task menu (2.4).
- **0.28.0** `setup`: own commands at every start (2.3).
- **0.27.0** `clean`: folders of the project that are removed at every start (2.2). Sources of Python and Git decided (2.1).

## PowerShell projects (M1), 2026-12-25 to 2026-12-28

- **0.26.0** Command line: `start`, `list` and `end` for a space that serves several calls (1.35). List of open manual tests.
- **0.25.0** Programs that detach themselves end with their space (1.34).
- **0.24.0** Test matrix with several versions of PowerShell and modules (1.37).
- **0.23.0** Code coverage (1.33), logins on the command line (1.36).
- **0.22.0** Command line: `--locked` for CI servers (1.32).
- **0.21.0** Command line: `check`, `test`, `run`, `exec`, with JSON and JUnit (1.31).
- **0.20.0** Shared templates of a company (1.30).
- **0.19.0** `examples/powershell-module`; the prototype was removed (1.20).
- **0.18.0** Logins for repositories (1.19).
- **0.17.0** Modules from other repositories: NuGet v2, v3 and folders (1.18).
- **0.16.0** Modules from a folder or network share (1.17).
- **0.15.0** Log of all modules that tests have loaded (1.16).
- **0.14.0** Modules are compared with the lock file; `Install-Module` is blocked, `Install-SpaceModule` added (1.15).
- **0.13.0** List of allowed system modules (1.14).
- **0.12.0** Remote-SSH, tunnels and browser (1.13).
- **0.11.0** Rules for companies (1.28, 1.29).
- **0.10.0** Form for `winspace.yaml` and profiles (1.27).
- **0.9.0** Suggestions and explanations while writing `winspace.yaml` (1.26).
- **0.8.0** Managing profiles and templates, system check (1.24, 1.25).
- **0.7.0** Lists of spaces and storage, managing modules (1.22, 1.23).
- **0.6.0** Creating `winspace.yaml` and a new module (1.12).
- **0.5.0** Pester in the Test Explorer (1.11).
- **0.4.0** Profiles with parallel spaces, templates, view in the side bar (1.21).
- **0.3.0** First usable extension: start, renew and end a space, terminals (1.9, 1.10).
- **0.2.0** Core: configuration, safe deletion, downloads, lock file, spaces, PowerShell with modules (1.1 to 1.8).

## Proof (M0), 2026-12-25

- Prototype, tested on Windows Server 2022 and 2025, and the technical plan (0.1 to 0.3).

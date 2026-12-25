# WinSpace

Fresh, disposable development environments for Windows, right inside VS Code.
Describe your tools, dependencies and setup steps in one YAML file and start
every session and test run in a clean space. No WSL, no Docker, no admin rights.

> **Status: early development.** There is no release yet. This page describes
> the goals and the planned design. Details are in the
> [technical plan](docs/technical-plan.md) and the
> [work packages](docs/work-packages.md). Known limits are in the
> [problem log](docs/problems.md).

## Why

Development machines collect leftovers: globally installed tools, old modules,
stale caches. Code then works on one machine and fails on the next. WinSpace
gives each project an environment that is defined in the repository and starts
empty every time.

## Goals

- **Always clean:** every session and test run starts from an empty space.
- **Native Windows:** no WSL, Linux, Docker or admin rights.
- **PowerShell 5.1 and 7:** develop and test modules in both versions.
- **More than PowerShell:** Node, Python and Git as further tools.
- **Reproducible:** pinned versions, shared through your repository.
- **Part of VS Code:** terminals, tasks and tests run inside the space.

## Planned configuration

WinSpace generates a `winspace.yaml` for your project. Draft:

```yaml
version: 1
name: my-project

space:
  autostart: true    # set up when the project opens

tools:
  powershell: ["5.1", "7.6.11"]
  node: "22.11.0"

powershell:
  module: MyModule/MyModule.psd1
  systemModules: all   # or a list of the only ones allowed
  dependencies:
    Pester: "5.7.1"

clean:               # removed at every start
  - node_modules

env:
  APP_ENV: dev

setup:
  - npm ci

tasks:
  test: npm test
```

## How it will work

1. Open a project in VS Code and let WinSpace create `winspace.yaml`.
2. When you open a trusted project, WinSpace sets up a new space from that file.
3. Terminals and tasks run in that space. Every Pester run gets its own.
4. When you close the project, the space is deleted.

## Planned platforms

Windows 11 and Windows Server 2022 and 2025, x64. On servers, work directly
on the machine or connect through VS Code Remote-SSH or Remote Tunnels.

## Not a security sandbox

WinSpace separates environments, not permissions. Programs run with your user
rights, and the registry, installed programs and services are shared with your
machine. Only open projects you trust.

## Planned repository layout

| Path | Content |
| --- | --- |
| `extension/` | VS Code extension |
| `schema/` | JSON schema for `winspace.yaml` |
| `examples/` | Sample projects |
| `docs/` | Technical plan and user documentation |
| `.claude/` | Instructions and settings for Claude Code |

## License

[MIT](LICENSE)

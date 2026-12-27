# WinSpace

Fresh, disposable development environments for Windows, right inside VS Code.
Describe your tools, dependencies and setup steps in one YAML file and start every
session and test run in a clean space. No WSL, no Docker, no admin rights.

> **Status: early development.** There is no release yet.
>
> | Part | State |
> | --- | --- |
> | Checking `winspace.yaml` in the editor | works |
> | Spaces with PowerShell 5.1, 7 and modules from the Gallery | works, tested on Windows Server 2022 and 2025 |
> | Terminals for PowerShell and `cmd` | works, tested on Windows Server 2022 and 2025 |
> | Profiles with parallel spaces, view for profiles, projects and templates | works, tested on Windows Server 2022 and 2025 |
> | Pester tests in the Test Explorer, each run in a fresh space | works, tested on Windows Server 2022 and 2025 |
> | Test matrix with several versions of PowerShell and modules | works, tested on Windows Server 2022 and 2025 |
> | Code coverage in the editor and for CI servers | works, tested on Windows Server 2022 and 2025 |
> | Creating `winspace.yaml` and a new module | works, tested on Windows Server 2022 and 2025 |
> | Form for `winspace.yaml` and profiles, beside the text | works, tested on Windows Server 2022 and 2025 |
> | Suggestions and explanations while writing `winspace.yaml` | works, tested on Windows Server 2022 and 2025 |
> | Managing modules, spaces and storage in the side bar | works, tested on Windows Server 2022 and 2025 |
> | [Rules for companies](docs/company-rules.md): allowed modules, mirrors, shared templates | works, tested on Windows Server 2022 and 2025; group policy template not tested |
> | Own module sources: folders, NuGet v2 and v3, with login | works, tested on Windows Server 2022 and 2025; private feeds of real services not tested |
> | [Command line](docs/command-line.md) for CI servers, scripts and agents | works, tested on Windows Server 2022 and 2025; Forgejo not tested |
> | Node, Python, Git, .NET | planned (M2) |
> | Debugger | planned (M3) |

## Why

Development machines collect leftovers: globally installed tools, old modules, stale
caches. Code then works on one machine and fails on the next. WinSpace gives each project
an environment that is defined in the repository and starts empty every time.

## Goals

- **Always clean:** every session and test run starts from an empty space.
- **Native Windows:** no WSL, Linux, Docker or admin rights.
- **PowerShell 5.1 and 7:** develop and test modules in both versions, independent of the
  modules installed on the computer.
- **More than PowerShell:** Node, Python and Git as further tools.
- **Reproducible:** pinned versions, shared through your repository.
- **Part of VS Code:** terminals, tasks and tests run inside the space. The extension is the main way to use WinSpace.
- **Also without VS Code:** the same tests on a CI server or for an agent. The command line is an addition; both read
  the same files and can be used side by side.

## Configuration

```yaml
version: 1
name: my-module

tools:
  powershell: ["5.1", "7.6.11"]

powershell:
  module: MyModule/MyModule.psd1
  systemModules: all        # or a list of the only ones allowed
  dependencies:
    Pester: "6.3.0"
```

A complete project to try is in [`examples/powershell-module`](examples/powershell-module/README.md).
All entries, sources for private modules and more examples are in the
[configuration reference](docs/configuration.md).

## How it will work

1. Open a project in VS Code and let WinSpace create `winspace.yaml`.
2. When you open a trusted project, WinSpace sets up a new space from that file.
3. Terminals and tasks run in that space. Every Pester run gets its own.
4. When you close the project, the space is deleted.

A space is a folder and a set of environment variables, not a virtual machine.
[How a space works](docs/how-a-space-works.md) shows the details.

## Platforms

Windows 11 and Windows Server 2022 and 2025, x64. On servers, work directly on the
machine or connect through VS Code Remote-SSH or Remote Tunnels, see
[Working on a server](docs/remote.md).

## Not a security sandbox

WinSpace separates environments, not permissions. Programs run with your user rights, and
the registry, installed programs and services are shared with your machine. Only open
projects you trust. Protection for agents and untrusted code is
[planned](docs/technical-plan.md#17-after-version-1-protection-for-agents-and-untrusted-code) for after version 1. Known limits are in the [problem log](docs/problems.md).

## Documentation and development

The [documentation](docs/README.md) has an overview of all documents. To work on WinSpace
itself, start with the [development guide](docs/development.md).

## License

[MIT](LICENSE)

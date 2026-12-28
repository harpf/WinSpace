# WinSpace

Fresh, disposable development environments for Windows, right inside VS Code.
Describe your tools, dependencies and setup steps in one YAML file and start every
session and test run in a clean space. No WSL, no Docker, no admin rights.

> **Early development.** The extension and the command line can be tried, but there is no release yet and
> entries of `winspace.yaml` can still change. Today WinSpace supports PowerShell, Node and Python projects, with
> Git if they need it; .NET is planned.

## Why

Development machines collect leftovers: globally installed tools, old modules, stale
caches. Code then works on one machine and fails on the next. WinSpace gives each project
an environment that is defined in the repository and starts empty every time.

- **Only what you need:** a space contains the tools that you list, nothing else. Node or Git are never required in it.
- **Always clean:** every session and test run starts from an empty space.
- **Native Windows:** no WSL, Linux, Docker or admin rights.
- **PowerShell 5.1 and 7:** develop and test modules in both versions, independent of the
  modules installed on the computer.
- **Reproducible:** exact versions and a lock file with checksums, shared through your repository.
- **Part of VS Code:** terminals, tasks and tests run inside the space. The extension is the main way to use WinSpace.
- **Also without VS Code:** the same tests on a CI server or for an agent, from the same files.

## Try it

1. Open the newest successful run of the workflow
   [CI](https://github.com/harpf/WinSpace/actions/workflows/ci.yml) and download `winspace-vsix`. You need to be
   signed in to GitHub. Builds are kept for 14 days at most.
2. Unpack the ZIP file. In VS Code 1.90 or later, open the extensions, then `...` and "Install from VSIX".
   To work on a server, install it there, see [Working on a server](docs/remote.md).
3. Open [`examples/powershell-module`](examples/powershell-module/README.md), or your own project and run
   **WinSpace: Create winspace.yaml**. WinSpace proposes the content for PowerShell projects.
4. Trust the folder. WinSpace creates the space; then open a terminal with **WinSpace: Open Terminal** or run
   the tests in the Test Explorer.

[Getting started](docs/getting-started.md) shows these steps in detail and the daily work after them. If something fails, see
[Solving problems](docs/troubleshooting.md).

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
    dbatools: "2.1.0"
  testMatrix:               # optional: tests run with every combination
    dependencies:
      dbatools: ["1.1.145", "2.1.0"]
```

You can edit the file as text, with suggestions and checks, or in a form. Profiles such as `winspace.old.yaml`
contain only what differs. All entries, sources for private modules and more examples are in the
[configuration reference](docs/configuration.md).

## How it works

1. When you open a trusted project, WinSpace sets up a new space from `winspace.yaml`.
2. Terminals and tasks run in that space. Every test run gets a space of its own.
3. When you close the project, all programs started in the space end, and it is deleted. Your project folder stays as it is, except for the
   folders you list under `clean`.

A space is a folder and a set of environment variables, not a virtual machine.
[How a space works](docs/how-a-space-works.md) shows the details.

## Command line

The command line needs Node 20 or later, but no VS Code:

```powershell
winspace check
winspace test --locked --junit results.xml
winspace run Build.ps1 -Configuration Release
winspace start    # a space for several calls, for example from an agent
```

[Installing, options and an example for CI](docs/command-line.md)

## State

"Works" means: tested automatically on Windows Server 2022 and 2025.

| Part | State |
| --- | --- |
| Spaces with PowerShell 5.1, 7 and modules from the PowerShell Gallery | works |
| Terminals for PowerShell and `cmd`, tasks | works |
| Pester 6 in the Test Explorer, with code coverage | works |
| Test matrix with several versions of PowerShell and modules | works |
| Creating `winspace.yaml` or a new module, form, suggestions and checks | works |
| Profiles with parallel spaces, templates, view in the side bar | works |
| Managing modules, spaces and storage | works |
| Removing folders such as `node_modules` at every start (`clean`), own commands after it (`setup`) | works |
| Own module sources: folders, NuGet v2 and v3, with login | works; private feeds of real services not tested |
| [Rules for companies](docs/company-rules.md): allowed modules, mirrors, shared templates | works; group policy template not tested |
| [Command line](docs/command-line.md) for CI servers, scripts and agents | works; Forgejo not tested |
| Windows 11, real connections through Remote-SSH and tunnels | [not tested yet](docs/manual-tests.md) |
| [Node](examples/node-app/README.md), if a project lists it | works; private npm registries with a login not yet |
| [Python](examples/python-app/README.md) from 3.11, if a project lists it | works; private indexes with a login not yet |
| [Git](docs/configuration.md#tools), if a project lists it | works; push with a login not tested |
| .NET | planned (M2) |
| Debugger | planned (M3) |

The [changelog](CHANGELOG.md) lists what each version added, the [work packages](docs/work-packages.md) what comes next, the [problem log](docs/problems.md) known limits.

## Platforms

Windows 11 and Windows Server 2022 and 2025, x64. On servers, work directly on the
machine or connect through VS Code Remote-SSH or Remote Tunnels, see
[Working on a server](docs/remote.md).

## Not a security sandbox

WinSpace separates environments, not permissions. Programs run with your user rights, and
the registry, installed programs and services are shared with your machine. Only open
projects you trust. Protection for agents and untrusted code is
[planned](docs/technical-plan.md#17-after-version-1-protection-for-agents-and-untrusted-code) for after version 1.

## Documentation and development

The [documentation](docs/README.md) has an overview of all documents. To work on WinSpace
itself, start with the [development guide](docs/development.md).

## License

[MIT](LICENSE)

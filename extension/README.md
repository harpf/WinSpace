# WinSpace

Fresh, disposable development environments for Windows, defined in `winspace.yaml`. No WSL, no Docker, no admin rights.

**Early development.** There is no release yet, and entries of `winspace.yaml` can still change.

- A new, empty space at every start, with exactly the tools that the project lists: PowerShell 5.1 and 7 with modules, Node, Python. Nothing is added by itself.
- Terminals and tasks in the space, Pester tests in spaces of their own, with coverage and a test matrix.
- Profiles that run side by side, a form for `winspace.yaml`, templates, management of modules and storage.
- Works directly on a server, through Remote-SSH and through tunnels.

Git, .NET and the debugger follow, see the [work packages](https://github.com/harpf/WinSpace/blob/main/docs/work-packages.md).

Start with [Getting started](https://github.com/harpf/WinSpace/blob/main/docs/getting-started.md), or open one of the
[examples](https://github.com/harpf/WinSpace/tree/main/examples). All settings are in the
[configuration reference](https://github.com/harpf/WinSpace/blob/main/docs/configuration.md).

WinSpace is not a security sandbox. Programs run with your rights. Only open projects you trust.

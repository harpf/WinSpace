# Getting started

From an empty computer to a running project in VS Code. You need VS Code 1.90 or later on Windows 11 or on Windows Server
2022 or 2025, x64, and access to the internet. Administrator rights, WSL and Docker are not needed.

Contents: [Install](#install) · [First project](#first-project) · [Every day](#every-day) · [Node and Python](#node-and-python) ·
[Share the project](#share-the-project) · [What to know](#what-to-know)

## Install

There is no release yet. Use the newest build:

1. Sign in to GitHub, open the newest successful run of [CI](https://github.com/harpf/WinSpace/actions/workflows/ci.yml) and download
   `winspace-vsix`. Unpack the ZIP file.
2. In VS Code, open the extensions, then `...` and "Install from VSIX".
3. Run **WinSpace: Check System** from the command palette (`Ctrl+Shift+P`). It names everything that would get in the way.

To work on a server from your own computer, connect first and install WinSpace after that, see [Working on a server](remote.md).

## First project

1. Open a folder in VS Code and trust it. WinSpace runs nothing in folders that you do not trust.
2. Run **WinSpace: Create winspace.yaml**. If there is a PowerShell module in the folder, WinSpace proposes a file for it. In an empty folder it
   can create a small module with a first test.
3. The space starts by itself. The status bar shows each step, then the package symbol. The first start loads the tools and takes longer than later ones.
4. Run **WinSpace: Open Terminal** and choose a shell. The name of the terminal starts with `Space`. The module of the project is loaded.
5. Run the tests in the Test Explorer. Each version of PowerShell gets a new space of its own.

If something fails, the message offers "Show Log". [Solving problems](troubleshooting.md) explains the messages.

## Every day

A click on **WinSpace** in the status bar opens the menu with the most important commands.

| I want to | How |
| --- | --- |
| start again with an empty space | **Renew Space**, `Ctrl+Alt+R` |
| try a module without changing the project | `Install-SpaceModule <name>` in a PowerShell terminal, see [details](configuration.md#trying-a-module-in-a-terminal) |
| add a module for good | WinSpace view, context menu of a profile, "Add PowerShell Module" |
| look for newer versions | the same menu, "Check for Newer Versions" |
| change settings without YAML | **Open Form**, see [form or text](configuration.md#form-or-text) |
| work with other versions at the same time | **Create Profile**, then **Switch Profile**, `Ctrl+Alt+W`, see [profiles](configuration.md#profiles) |
| run tests with several versions of a module | [`testMatrix`](configuration.md#testmatrix) |
| run a build | enter it under [`tasks`](configuration.md#tasks), then **Run Task** |
| see how much space is used | "Spaces and Storage" in the WinSpace view |
| use the same project on a CI server | [command line](command-line.md#ci) |

After a change of `winspace.yaml` the status bar turns yellow. The old space keeps working until you renew it.

## Node and Python

A space contains only what `tools` lists. A PowerShell project needs neither Node nor Git, and a Node project needs no `powershell` entry.
WinSpace does not propose files for Node and Python yet, so start from an example:

| Project | Start from |
| --- | --- |
| PowerShell module | [`examples/powershell-module`](../examples/powershell-module/README.md) |
| Node | [`examples/node-app`](../examples/node-app/README.md) |
| Python | [`examples/python-app`](../examples/python-app/README.md) |

Copy `winspace.yaml` into your project, change `name` and the versions, and delete a copied `winspace.lock`; WinSpace writes a new one. Folders
with packages, `node_modules` or `.venv`, belong under [`clean`](configuration.md#clean) and in `.gitignore`. For `clean`, the project must be a Git
repository, and Git must be installed on the computer or listed under `tools`.

## Share the project

Commit `winspace.yaml`, `winspace.lock` and the same pair for each profile. Everybody who opens the project then gets the same versions, and
the lock file makes sure that a download has not changed. Never write passwords or tokens into these files.

## What to know

- **Everything in the space is temporary.** Files in `$HOME` and `TEMP`, installed packages and running programs end with it. Your project folder stays,
  except for the folders under `clean`.
- **It ends when you close or reload the window.** A browser or an editor that you start from a terminal of the space ends as well.
- **It is not a security sandbox.** Programs run with your rights. The registry, services and the network are the ones of your computer. See
  [what isolates and what does not](how-a-space-works.md#what-isolates-and-what-does-not).
- **Other extensions work outside of the space,** for example the ones for PowerShell and Python. The debugger is not connected yet.

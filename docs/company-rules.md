# Rules for companies

An administrator can define for a computer what WinSpace may load. Users do not need this page;
without rules, WinSpace works as described in the [configuration reference](configuration.md).

**State:** built in packages 1.29 and 1.30 and tested on Windows Server 2022 and 2025 by writing to the
registry. **Not tested:** the template in the group policy editor, a real domain and Intune.

Contents: [Setting rules](#setting-rules) · [Rules](#rules) · [Mirrors](#mirrors) · [Templates](#templates) · [Effect](#effect) ·
[Limits](#what-the-rules-cannot-do) · [Decisions](#decisions)

## Setting rules

Rules are values of the registry key `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\WinSpace` (64 bit).

**With group policies:** copy `policies/WinSpace.admx` to `C:\Windows\PolicyDefinitions` or to the
central store of the domain, and `policies/en-US/WinSpace.adml` to the folder `en-US` there. The
rules then appear under Computer Configuration, Administrative Templates, WinSpace.

**To try it out,** in a PowerShell with administrator rights:

```powershell
$key = 'HKLM:\SOFTWARE\Policies\WinSpace'
New-Item $key -Force
New-ItemProperty $key -Name BlockedModules -PropertyType MultiString -Value 'Old.Module', 'Test.*'
New-ItemProperty $key -Name ContactText -PropertyType String -Value 'Questions: it@example.com'
Remove-Item $key   # removes all rules again
```

"WinSpace: Check System" shows the active rules.

## Rules

| Rule | Example | Effect |
| --- | --- | --- |
| `GalleryMirror` | `https://nuget.example.com/psgallery` | Modules come from this address instead of the PowerShell Gallery |
| `PowerShellMirror` | `https://files.example.com/powershell` | PowerShell 7 comes from this address instead of GitHub |
| `NodeMirror` | `https://files.example.com/node` | Node comes from this address instead of nodejs.org, if a project uses it |
| `PythonMirror` | `https://files.example.com/python` | Python comes from this address instead of python.org, if a project uses it |
| `GitMirror` | `https://files.example.com/git` | Git comes from this address instead of GitHub, if a project lists it |
| `AllowedModules` | `Pester`, `Company.*` | Only these modules may be loaded |
| `BlockedModules` | `Old.Module` | These modules may not be loaded; stronger than `AllowedModules` |
| `MinimumPowerShell` | `7.6.0` | Older versions of PowerShell 7 are refused. 5.1 is not affected. |
| `AllowedRepositories` | `PSGallery`, `https://pkgs.example.com/org/*` | Modules come only from these repositories. `PSGallery` stands for the PowerShell Gallery and must be in the list if it may be used. |
| `AllowModulesFromPath` | `false` | No modules with a `path` in `winspace.yaml`, that is from a folder or share. Without the rule they are allowed. |
| `TemplateFolder` | `\\server\winspace-templates` | Shows the templates in this folder to all users, see [templates](#templates) |
| `ContactText` | `Questions: it@example.com` | Appears below every message about a rule |

Lists are texts with several lines (`REG_MULTI_SZ`) or one text separated by commas. `*` stands
for any characters. If tests are used, `Pester` must be among the allowed modules. The
module of the project itself and modules that belong to Windows and PowerShell are not checked.

The lists of modules also apply to modules from a folder, but only their name is compared. Forbid
the source with `AllowModulesFromPath` if the origin matters.

For `AllowedRepositories`, name web addresses, shares and complete paths. `*` stands for any
characters; without it, exactly this address is meant. Upper and lower case make no difference.
Relative folders in `winspace.yaml` never fit. If the Gallery is not in the list, WinSpace does not
ask it for suggestions either.

## Mirrors

| Rule | Replaces | Must offer |
| --- | --- | --- |
| `GalleryMirror` | `https://www.powershellgallery.com/api/v2` | The interface of NuGet version 2, for example `/package/Pester/6.3.0`; for the search also `/Search()` and `/FindPackagesById()` |
| `PowerShellMirror` | `https://github.com/PowerShell/PowerShell/releases/download` | `/v7.6.11/PowerShell-7.6.11-win-x64.zip` and `/v7.6.11/hashes.sha256`. Optional: `/lts.json` with the content of `https://aka.ms/pwsh-buildinfo-lts`, for the newest version |
| `NodeMirror` | `https://nodejs.org/dist` | `/v24.24.0/node-v24.24.0-win-x64.zip` and `/v24.24.0/SHASUMS256.txt`. Optional: `/index.json`, for suggestions of versions |
| `PythonMirror` | `https://www.python.org/ftp/python` | `/index-windows.json`, the further lists that it names, and `/3.14.3/python-3.14.3-amd64.zip` |
| `GitMirror` | `https://github.com/git-for-windows/git/releases/download` | `/v2.47.1.windows.1/MinGit-2.47.1-64-bit.zip` and `/v2.47.1.windows.1/release.json` with the answer of `https://api.github.com/repos/git-for-windows/git/releases/tags/v2.47.1.windows.1`. Optional: `/latest.json` with the one of `.../releases/latest`, for suggestions of versions |

- Only `https://`. WinSpace never falls back to the public address.
- The lock file keeps the public address, so that a project works inside and outside the
  company. The checksum is compared in both cases, so the mirror must offer the same files.

## Templates

`TemplateFolder` names a folder with templates for `winspace.yaml` and profiles, for example with the
approved versions and the internal repository.

- Each file `name.yaml` directly in the folder is a template. The name has up to 40 letters,
  digits, `_` and `-`. Other files and subfolders are ignored.
- To make a template, save a profile with "Save as Template" and copy the file from "Open Folder with
  Templates" into the folder.
- **Users** see the templates in the list "Templates" with the note "company". They can view them, use
  them in a project or copy them to their own templates, but not change, rename or delete them.
- **A project gets a copy.** Later changes of the template do not reach existing projects.
- **Rights:** give users only the right to read. WinSpace never writes there, but other programs
  could. Whoever may write there decides what new projects of all users load.
- The rule is a share or a complete path. Drive letters of network drives often do not exist
  through SSH or a tunnel, so prefer `\\server\folder`.
- **The server must be allowed in VS Code,** see [servers for shares](configuration.md#servers-for-shares). This is a
  setting of each user; WinSpace cannot take it over.
- **Without the folder** everything else works. The list and "Check System" name the reason. WinSpace waits
  at most 10 seconds, and never while a space starts.
- The list is read when the view opens and with "Refresh Templates".
- A template does not bypass other rules. If it names a blocked module, the space does not start.

## Effect

- **Before downloading.** Every module is checked before it is loaded, also those that another
  module needs. If one is not allowed, the start stops and nothing stays behind. Entries in a
  lock file do not bypass the rules.
- **Everywhere the same.** Terminals, test runs, all profiles, search, suggestions and the form
  follow the rules. The editor marks modules that are not allowed while typing.
- **With a reason.** Example: `Old.Module is blocked by a rule of your company. Questions:
  it@example.com`. The error code is `BLOCKED_BY_COMPANY`.
- **Visible.** "Check System" lists the active rules.
- **Safe in case of mistakes.** If a rule cannot be read or understood, WinSpace does not start
  spaces and names the rule. This includes unknown names, for example a rule that only a newer
  version of WinSpace knows. The error code is `RULES_INVALID`. So update WinSpace on all computers
  before you set a new rule. `TemplateFolder` needs WinSpace 0.20.0. If only its folder cannot be reached, spaces start.
- **When.** Rules are read at every start of a space. A running space is not ended.

## What the rules cannot do

The rules control WinSpace, not the computer. A developer can still download a module by hand,
also with a command under `setup`, or start PowerShell outside a space. Packages that `npm` or `pip` load are not
checked either; an `.npmrc` in the project or `PIP_INDEX_URL` under `env` can name an internal address. The rules are therefore no protection against people who
want to get around them. That needs Windows itself, for example App Control or AppLocker, and
the VS Code policy `AllowedExtensions`. It can allow single versions of WinSpace, so that an
older one without these rules cannot be used. Every allowed version must be listed; a
minimum version is not possible.

## Decisions

Agreed with the project owner on 2026-12-26:

| No. | Question | Decision |
| --- | --- | --- |
| A | Where are the rules stored? | Registry, for group policies. An extension cannot add policies to VS Code, settings and files of the project can be changed by users, and a folder such as `C:\ProgramData` would have to be protected on every computer. |
| B | Which rules come first? | The six from package 1.29. `AllowModulesFromPath` followed with 1.17, `AllowedRepositories` with 1.18. |
| C | What happens with an unreadable rule? | No space starts |
| D | May a developer make an exception? | No, only the administrator changes rules |
| E | Shared templates from a network folder? | Yes, built in 1.30. Users can only read them and get copies. |

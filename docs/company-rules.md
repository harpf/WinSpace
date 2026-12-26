# Rules for companies (proposal)

**Status: proposal for package 1.28.** Nothing of this is built. It becomes binding when the
project owner has agreed to the [open decisions](#open-decisions).

## Goal

An administrator defines once what WinSpace may load on many computers. Developers see the
reason when something is not allowed. Without rules, nothing changes, and WinSpace still
needs no administrator rights.

## What the rules cannot do

The rules control WinSpace, not the computer. A developer can still download a module by hand
or start PowerShell outside a space. The rules are therefore no protection against people who
want to get around them. That needs Windows itself, for example App Control or AppLocker, and
the VS Code policy `AllowedExtensions`. It can allow single versions of WinSpace, so that an
older one without these rules cannot be used. Every allowed version must be listed; a
minimum version is not possible.

## Where the rules are stored

Proposal: in the registry under `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\WinSpace`. Group
policies write there, users can normally only read there, and it works the same for direct
use, SSH and tunnels, because WinSpace runs on the computer that has the rules. WinSpace
provides a template (ADMX) so that the rules appear in the group policy editor.

| Alternative | Why not |
| --- | --- |
| Policies of VS Code | An extension cannot add its own; Microsoft maintains the list |
| Settings of VS Code | Users can change them |
| File in `C:\ProgramData` | The administrator would have to protect the folder on every computer |
| File in the project | Everyone who works on the project can change it |

## Rules of the first version

| Rule | Example | Effect |
| --- | --- | --- |
| `GalleryMirror` | `https://nuget.example.com/psgallery` | Modules come from this address instead of the PowerShell Gallery |
| `PowerShellMirror` | `https://files.example.com/powershell` | PowerShell 7 comes from this address instead of GitHub |
| `AllowedModules` | `Pester`, `Company.*` | Only these modules may be loaded |
| `BlockedModules` | `Old.Module` | These modules may not be loaded; stronger than `AllowedModules` |
| `MinimumPowerShell` | `7.6.0` | Older versions of PowerShell 7 are refused. 5.1 is not affected. |
| `ContactText` | `Questions: it@example.com` | Appears below every message about a rule |

With package 1.18 (other repositories) follow `AllowedRepositories`, a list of addresses, and
`AllowModulesFromPath`.

A mirror must offer the same files. For PowerShell 7, that includes the published list of
checksums. The lock file keeps the original address, so that a project works inside and
outside the company; the checksum is compared in both cases.

## Effect

- **Before downloading.** All modules are checked, also those that another module needs. If one
  is not allowed, the start stops before anything is loaded. Entries in a lock file do not
  bypass the rules.
- **Everywhere the same.** Terminals, test runs, all profiles, search, suggestions and the form
  follow the rules. The editor marks modules that are not allowed while typing.
- **With a reason.** Example: `Old.Module is blocked by a rule of your company. Questions:
  it@example.com`. The error code is `BLOCKED_BY_COMPANY`.
- **Visible.** "Check System" lists the active rules.
- **Safe in case of mistakes.** If a rule cannot be read or understood, WinSpace does not start
  spaces and names the rule. Ignoring it would be worse.
- **When.** Rules are read at every start of a space. A running space is not ended.

## Open decisions

| No. | Question | Proposal |
| --- | --- | --- |
| A | Where are the rules stored? | Registry, for group policies |
| B | Which rules come first? | The six above |
| C | What happens with an unreadable rule? | No space starts |
| D | May a developer make an exception? | No, only the administrator changes rules |
| E | Should a company provide shared templates from a network folder? | Yes, but as a package of its own later |

## Tests

The Windows servers of the CI allow writing to this part of the registry, so reading and the
effect of the rules can be tested there, in 5.1 and 7. A real domain with group policies and
Intune cannot be tested there and stays open until someone tries it.

## Packages after agreement

| No. | Package |
| --- | --- |
| 1.29a | Read rules, `AllowedModules`, `BlockedModules`, `MinimumPowerShell`, `ContactText`, show in "Check System" |
| 1.29b | Mirrors for the Gallery and PowerShell 7; also replaces that part of 2.9 |
| 1.29c | ADMX template and guide for administrators |

# Measurements

Work package 0.3, measured on 2026-12-25 with the [prototype](https://github.com/harpf/WinSpace/tree/a8f7a26635ce8500bec2d2ca195e5f2ce74e2f2e/prototype) on GitHub-hosted
runners (4 CPUs, x64), PowerShell 7.6.11. Values are from
a run on commit `106eca9`
unless stated otherwise.

**Limit:** Defender real-time protection is off on these runners. Machines with
active protection will be slower, especially when unpacking. Windows 11 was not
measured. Both follow in work package 0.4.

## Node example

2026-12-28, `examples/node-app` on the servers of GitHub, first and second start. Packages are loaded again at every start.

| | Server 2022 and 2025 |
| --- | --- |
| Loading and checking Node 24.24.0 | 0.1 to 0.6 s |
| Creating the space with Node | 2.5 to 6.1 s |
| `clean` | up to 0.7 s |
| `npm ci` with three packages | 8.9 to 21.5 s |

## Kept space of the command line

Trial on 2026-12-27 on Windows Server 2022 and 2025, before package 1.35 was built. Each call prints one line with the module of the example.

| | Own space for each call | Kept space |
| --- | --- | --- |
| `run` with 5.1 | 5.5 to 10.8 s | 0.6 to 1.2 s |
| `run` with 7 | 6.9 to 9.6 s | 0.7 to 2.0 s |
| `start`, once | | 8.4 to 10.8 s |

## Test space, create to delete

Four runs each, including the download of Pester. Target: 5 s.

| System | Windows PowerShell 5.1 | PowerShell 7 |
| --- | --- | --- |
| Windows Server 2022 | 2.4 to 2.7 s | 2.4 to 2.6 s |
| Windows Server 2025 | 2.9 to 3.0 s | 3.0 to 3.2 s |

Creating and deleting the folders takes less than 50 ms together. Nearly all of
the time is spent in the PowerShell process.

## PowerShell 7 archive, 658 files

Needed for every session because of decision 2. Three runs each.

| Step | Server 2022 | Server 2025 |
| --- | --- | --- |
| Check SHA-256 | 0.1 to 0.2 s | 0.1 to 0.2 s |
| Unpack with .NET | 2.6 to 5.8 s | 4.0 to 5.0 s |
| Unpack with `tar.exe` | 2.7 to 3.1 s | 1.8 to 2.9 s |
| Unpack with the new extension (1.4) | 1.7 to 1.8 s | 1.6 to 2.9 s |
| Delete | 0.1 to 0.7 s | 0.2 s |

A session with PowerShell 7 is therefore estimated at 5 to 10 s. The target is
15 s. This is a sum of single steps, not a measured session: the prototype does
not unpack PowerShell 7 for every space yet.

## New extension, whole way

Measured in packages 1.7 and 1.8 with a module that needs PowerShellGet and
PackageManagement, plus Pester. Three runs per server.

| Step | Server 2022 | Server 2025 |
| --- | --- | --- |
| Create a space with PowerShell 7 | 2.4 to 6.1 s | 2.4 to 6.0 s |
| Read the manifest, load four packages | 5.1 to 5.8 s | 5.7 to 6.7 s |
| First command in 5.1, including these modules | **7.6 to 16.0 s** | **6.5 to 26.6 s** |
| First command in 7, including these modules | 1.6 to 2.0 s | 1.6 to 2.5 s |
| Delete the space | 0.1 to 0.2 s | 0.2 to 0.3 s |

Creating and loading together take 7 to 12 s and stay below the target of 15 s for a
session.

## Why the first start of 5.1 is slow

Measured in package 1.10: five new, empty spaces one after the other on the same machine.
Each started 5.1, loaded PackageManagement, PowerShellGet and Pester and then called a
command that does not exist. One run per server.

| Start | Server 2022 | Server 2025 |
| --- | --- | --- |
| First on this machine | 21.5 s | 34.2 s |
| - of this, the unknown command | 6.3 s | 17.2 s |
| Second to fifth, each with an empty space | 2.4 s | 3.2 to 3.4 s |
| - of this, the unknown command | 1.0 s | 1.6 to 1.7 s |

So the empty cache of the space costs 1 to 2 s, not 20. The rest occurs once per machine.
The probable cause is that Windows reads the files from disk for the first time; this was
not examined separately. Switching off the search for commands while modules load changed
nothing. The numbers of packages 1.7 and 1.8 above are all first starts.

## Session in VS Code

Renewing a space with 5.1, 7 and no modules, measured by the integration test: 1.7 s twice
on Server 2025, 3.7 and 10.2 s on Server 2022. The target is 15 s.

## Test run in VS Code

Measured in package 1.11 by the integration test: one file with four tests, a small module
and Pester 6.3.0, in 5.1 and then in 7. Eight runs per server, from the click to the result.

| | Server 2022 | Server 2025 |
| --- | --- | --- |
| Both versions together | 9.0 to 13.1 s | 10.1 to 12.7 s |

That is about 4.5 to 6.5 s per version; the target is 5 s. The first run of
5.1 on a machine takes longer: 15.6 and 19.7 s in the test with real sources (P03).

## Findings

1. **An empty module cache made 5.1 very slow.** The first command took 13 to 23 s,
   because 5.1 then analyses all Windows modules. A test space took 21 to 27 s.
   Loading `Microsoft.PowerShell.Management` and `Microsoft.PowerShell.Utility` by
   path before the first command reduces this step to about 0.05 s. The cache
   still starts empty. An unknown command can still trigger the search once.
2. **`PSModulePath` must not be inherited.** If the parent process is PowerShell 7,
   5.1 receives its module path and does not find its own commands such as
   `Get-FileHash`.
3. **`tar.exe` unpacks faster than .NET on Server 2025** and about equally fast on
   Server 2022. The new extension writes eight files at a time and is as fast as
   `tar.exe` or faster. It was measured in a separate run.

## Assessment

Both targets of decision 12 look reachable and decision 2 does not have to change,
provided that 0.4 confirms this with active Defender. Final decision: 0.5.

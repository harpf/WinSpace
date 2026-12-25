# Measurements

Work package 0.3, measured on 2026-12-25 with the prototype on GitHub-hosted
runners (4 CPUs, x64), PowerShell 7.6.11. Values are from
[run on commit `106eca9`](https://github.com/harpf/WinSpace/actions/workflows/m0-prototype.yml)
unless stated otherwise.

**Limit:** Defender real-time protection is off on these runners. Machines with
active protection will be slower, especially when unpacking. Windows 11 was not
measured. Both follow in work package 0.4.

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
session. The first start of 5.1 with such modules does not: it varied between 6.5 and
27 s. Loading only the space's settings takes 0.1 s, so the time is lost while the
modules load. The probable cause is the search through all Windows modules (P03). This
must be solved before 5.1 terminals are usable.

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

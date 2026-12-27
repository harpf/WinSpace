# Work packages

Breakdown of the milestones in the [technical plan](technical-plan.md). One
package is about one pull request. "After" names packages that must be done first.

## M0 Proof

| ID | Package | Done when | After |
| --- | --- | --- | --- |
| 0.1 | Import the PS Space prototype unchanged into `prototype/` | Files are in the repository, marked as temporary | |
| 0.2 | Workflow with the prototype's smoke test on `windows-2022` and `windows-2025`; PowerShell 7.6.11 instead of 7.5.4 | 5.1 and 7 pass twice in a row on both with the real PowerShell Gallery | 0.1 |
| 0.3 | Measure the start time per step, with and without archives on disk | Numbers are in `docs/measurements.md` | 0.2 |
| 0.4 | Manual test in VS Code on Windows 11 and on Windows Server: directly, Remote-SSH, Remote Tunnels | Terminal, renew, tests, close and a lost connection are checked in 5.1 and 7 | 0.2 |
| 0.5 | Review | Decisions 2 and 12 are confirmed or changed | 0.3, 0.4 |

The prototype was removed in 1.20. Its [last state](https://github.com/harpf/WinSpace/tree/a8f7a26635ce8500bec2d2ca195e5f2ce74e2f2e/prototype) stays in the history of Git.
The steps for 0.4 are in the [checklist](remote.md#checklist).

## M1 Core

Done: 1.1 to 1.34, 1.36 and 1.37. Next: 1.35. The project owner asked for profiles (1.21) before 1.11
and for 1.22 to 1.29 before 1.13. The project owner agreed on 2026-12-25 to start them before M0 is
finished. The results of 0.4 decide only whether tools are unpacked for every space.
Until then decision 2 applies; a change affects one function in `space.ts`.

| ID | Package | Done when | After |
| --- | --- | --- | --- |
| 1.1 | Project skeleton: TypeScript, bundling, lint, tests, CI | An empty extension is built and tested on Windows | |
| 1.2 | Schema and Config | All fields are checked; errors point to the line | 1.1 |
| 1.3 | Safe deletion | All rules from section 11 have tests, including junctions | 1.1 |
| 1.4 | Store and Lock | Changed, broken and missing downloads are handled | 1.1 |
| 1.5 | Space and environment | Nothing from the host is visible; leftovers are removed | 1.3 |
| 1.6 | Runner | Cancel ends the whole process tree | 1.5 |
| 1.7 | PowerShell tool module and module loading | 5.1 and 7 load the sample module with dependencies | 1.4, 1.6 |
| 1.8 | Child processes: examine `powershell.config.json` for 7 | Result is recorded, solution built or gap documented | 1.7 |
| 1.9 | Session with all states | Start, renew, cancel and failure are tested | 1.2, 1.7 |
| 1.10 | VS Code: commands, status bar, terminals, trust | Integration test passes | 1.9 |
| 1.11 | VS Code: Test Explorer for Pester | Results match the prototype | 1.10 |
| 1.12 | Generator for PowerShell projects | An empty folder becomes a working module project | 1.10 |
| 1.13 | Remote-SSH and Remote Tunnels, also from a browser: session end, reconnect, leftovers; examine Server Core | Checked on Server 2022 and 2025, result for Server Core is in the plan | 1.10 |
| 1.14 | `systemModules`: `all` or list | Only named modules can be called or imported in 5.1 and 7; decoy test passes on both servers | 1.7 |
| 1.15 | Compare modules with the lock file, block `Install-Module` in terminals and tests | A missing, additional or unlisted module stops the start | 1.14 |
| 1.16 | Log of loaded modules after test runs | Modules from outside cause a warning | 1.11, 1.15 |
| 1.17 | Module source: path | Relative, absolute and share; wrong version stops; source stays unchanged | 1.7 |
| 1.18 | Module sources: NuGet v2, v3 and folder with packages | One module of each kind loads in 5.1 and 7; no fallback to the Gallery | 1.7 |
| 1.19 | Login for repositories | Token is stored and sent only for its address; nothing in log, lock file or space | 1.10, 1.18 |
| 1.21 | Profiles with parallel spaces; view for profiles, projects and templates | Two profiles run side by side with different versions of a module; templates never overwrite | 1.10 |
| 1.22 | View of spaces and storage | Spaces of all windows are listed; another window ends its space on request; downloads can be deleted one by one | 1.21 |
| 1.23 | Manage modules and look for newer versions | Adding, changing and removing leaves the rest of the file unchanged | 1.22 |
| 1.24 | Manage profiles and templates: duplicate, rename, delete | Lock files follow; deletion goes to the recycle bin | 1.21 |
| 1.25 | System check | Names each problem with its solution; changes nothing itself | 1.22 |
| 1.26 | Help while writing `winspace.yaml`: completion, descriptions, versions | Works without other extensions | 1.23 |
| 1.27 | Form for `winspace.yaml` | Form and text show the same; comments stay | 1.23, 1.26 |
| 1.28 | Rules for companies: concept, see [rules for companies](company-rules.md) | Place, format and effect of the rules are decided with the project owner | 1.25 |
| 1.29 | Rules for companies: implementation | As decided in 1.28 | 1.28 |
| 1.30 | Shared templates of a company from a network folder | Templates appear in the view and cannot be changed there | 1.29 |
| 1.31 | Command line: `check`, `test`, `run`, `exec`; JSON and JUnit, see [command line](command-line.md) | The example passes on both servers without VS Code; no space stays behind | 1.29 |
| 1.32 | Command line for CI: `--locked` stops instead of changing the lock file | A CI run loads only what is in the lock file | 1.31 |
| 1.36 | Command line: logins for repositories with `--login <address>=<environment variable>` | Token reaches neither space, log, lock file nor another address | 1.32 |
| 1.33 | Code coverage in the Test Explorer and on the command line | Commands of both versions are added up and belong to the files of the project | 1.31 |
| 1.37 | [Test matrix](configuration.md#testmatrix): several versions of PowerShell 7 and of a module in one run | Results are separate for each combination, in VS Code and on the command line | 1.33 |
| 1.34 | End detached programs with a Windows job object, held by a hidden PowerShell 5.1 (P20, decision 23) | A program that detaches itself ends with its space | 1.31 |
| 1.35 | Command line: a space that serves several calls, for agents | It starts empty, ends on request or after a time limit, and is never reused after that | 1.34 |
| 1.20 | Remove `prototype/`, add `examples/powershell-module` | Only the new code remains | 1.11 to 1.19 |

### Proposal for a space that serves several calls

For package 1.35. **Not decided yet.**

```powershell
winspace start                          # creates a space and prints its ID
winspace run --space <id> -c "Get-Setting -Name host"
winspace exec --space <id> -- cmd /d /c build.cmd
winspace list                           # kept spaces: ID, project, profile, last use
winspace end <id>
```

- **Nothing changes without `--space`.** Such a call still creates its own empty space. A kept space is used only if a call names
  it, so nobody gets an old state by accident.
- **What stays between calls:** files in `TEMP` and `$HOME`, and programs in the background. Variables and loaded modules do not
  stay, because every call starts a new PowerShell.
- **End:** with `winspace end`, or by itself after 30 minutes without a call. `winspace start --idle <minutes>` changes this. A
  running call counts as use. After its end, a space cannot be used again.
- **Tests stay separate:** `winspace test` always uses new spaces and has no `--space`.
- **Changed files:** if `winspace.yaml` or the lock file has changed since the start, each call says so in the error output and
  still runs in the old state.
- `start` and `list` offer `--json`. `start` takes `--profile`, `--locked` and `--login` as `run` does.
- **VS Code** shows kept spaces under "Spaces and storage", where they can be ended.

How it works: `start` leaves a hidden process behind that owns the space and its guard. It starts all programs itself and
passes input, output and exit code through a named pipe with a random name and a secret, both stored in the folder of the space. If a
call is cancelled, its program ends.

Trial on 2026-12-27 on Windows Server 2022 and 2025:

| | Own space for each call | Kept space |
| --- | --- | --- |
| `run` with 5.1 | 5.5 to 10.8 s | 0.6 to 1.2 s |
| `run` with 7 | 6.9 to 9.6 s | 0.7 to 2.0 s |
| `start`, once | | 8.4 to 10.8 s |

- `start` returned at once when the space was ready, also with redirected output. The space kept running.
- A file in `TEMP` was there in the next call, a variable was not.
- A program ended when its call was killed, and a detached one ended with the space.
- **Rejected:** each call starts its program itself and only names it to the owner. This is up to 0.4 s faster, but the guard cannot take
  such processes, so detached programs survived. Node puts them into a job of its own, and Windows does not
  allow a process in two jobs that do not belong together.

Limits: about 90 MB for the guard and one Node process for each kept space. Programs see redirected output and no console. If the
tool that calls `winspace start` ends everything it has started, the space ends too; a CI server usually does this at the end of a job.

## M2 Tools

| ID | Package | Done when | After |
| --- | --- | --- | --- |
| 2.1 | Checksums for Python and Git | Source of the checksum is decided and in the plan | 1.4 |
| 2.2 | `clean` with Git checks and lock, also with several profiles (P23) | All refusal cases are tested | 1.3 |
| 2.3 | `setup` | Output, errors and cancel work | 1.9 |
| 2.4 | Tasks in a pseudoterminal | Host variables are not visible; colors and cancel work | 1.10 |
| 2.5 | Node | `examples/node-app` passes | 2.2, 2.3 |
| 2.6 | Python | `examples/python-app` passes with a new `.venv` | 2.1, 2.2, 2.3 |
| 2.7 | Git | `git` works in a space without Git on the host | 2.1 |
| 2.11 | .NET SDK, starting with .NET 10; NuGet caches in the space | Two projects use different SDK versions; nothing reaches the caches of the computer | 2.2, 2.3 |
| 2.8 | Generator for Node and Python | Both examples can be generated | 2.5, 2.6 |
| 2.9 | Mirrors and proxy | Start works against a local mirror only | 2.5, 2.6 |
| 2.10 | Nightly tool tests | Failures open an issue | 2.5, 2.6, 2.7 |

## M3 Comfort

| ID | Package | Done when | After |
| --- | --- | --- | --- |
| 3.1 | Examine debugging with the PowerShell extension in both versions | Decision is in the plan | M2 |
| 3.2 | Debugger | A breakpoint in the module stops in a space, or the gap is documented | 3.1 |
| 3.3 | Isolated tests for Node and Python | Leftovers in the project do not affect the result | M2 |
| 3.4 | Python interpreter of the space in the editor | Completion works without manual steps | M2 |
| 3.5 | Reload after changes to `winspace.yaml` | The outdated state is shown and can be renewed | M2 |

## M4 Release

| ID | Package | Done when | After |
| --- | --- | --- | --- |
| 4.1 | User documentation and troubleshooting by error code | Every code from section 12 is covered | M3 |
| 4.2 | German messages | All texts are translated | M3 |
| 4.3 | Test on a fresh Windows 11, on Server 2022 and 2025 in all three ways, and in a restricted company setup | Checklist is complete | M3 |
| 4.4 | Notice file, changelog, icon, Marketplace account | Requirements of the Marketplace are met | M3 |
| 4.5 | Release workflow | A tag creates a release with VSIX and checksum | 4.4 |
| 4.6 | Version 1.0 | VSIX is published on GitHub and in the Marketplace | 4.1 to 4.5 |

## After version 1

Protection for agents and untrusted code, optional: first an account with few rights on Windows Server,
then MXC and Windows Sandbox on Windows 11. Described in [section 17 of the technical plan](technical-plan.md#17-after-version-1-protection-for-agents-and-untrusted-code);
divided into packages after the release of 1.0.

## Definition of done

- Tests cover the change and pass on Windows Server 2022 and 2025.
- Both PowerShell versions were tested if scripts were changed.
- Plan, schema, `docs/configuration.md` and other documentation match the code.
- New problems and solved ones are recorded in `docs/problems.md`.
- No new runtime dependency without a reason.

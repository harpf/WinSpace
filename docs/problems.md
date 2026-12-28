# Problem log

Problems found while planning, building and testing WinSpace: what happens, why,
and what was decided. Read it before working on the affected part.

**Rules**

- Add an entry when a problem costs time, surprises, or limits users. Simple typing
  errors do not belong here.
- Numbers are never reused. Solved entries stay, because the cause can return.
- Say how sure the entry is. *Confirmed* means seen in a test or in official
  documentation. *Expected* means it follows from how Windows or PowerShell works,
  but nobody has seen it here yet.
- Status: `open`, `accepted` (limitation that stays), `solved`.

## Overview

| No. | Problem | Status | Sure | Package |
| --- | --- | --- | --- | --- |
| [P01](#p01-new-powershell-processes-see-modules-of-the-computer) | New PowerShell processes see modules of the computer | accepted | confirmed | 1.8 |
| [P02](#p02-install-module-in-tests-writes-to-the-user-profile) | `Install-Module` in tests writes to the user profile | solved | confirmed | 1.15 |
| [P03](#p03-first-unknown-command-is-slow) | First unknown command is slow | accepted | confirmed | 1.10 |
| [P04](#p04-start-time-with-active-defender-is-unknown) | Start time with active Defender is unknown | open | confirmed | 0.4 |
| [P05](#p05-windows-11-and-real-remote-connections-are-untested) | Windows 11 and real remote connections are untested | open | confirmed | 0.4 |
| [P06](#p06-shares-through-ssh-or-a-tunnel) | Shares through SSH or a tunnel | open | expected | 1.17, 1.18 |
| [P07](#p07-debugger-in-a-space) | Debugger in a space | open | expected | 3.1 |
| [P21](#p21-umlauts-from-powershell-arrive-damaged) | Umlauts from PowerShell arrive damaged | solved | confirmed | 1.7 |
| [P22](#p22-51-terminal-without-psreadline) | 5.1 terminal without PSReadLine | solved | confirmed | 1.10 |
| [P24](#p24-test-runs-miss-the-time-target-slightly) | Test runs miss the time target slightly | open | confirmed | 0.5 |
| [P25](#p25-closed-terminals-keep-running-on-a-server) | Closed terminals keep running on a server | solved | confirmed | 1.13 |
| [P26](#p26-no-recycle-bin-through-a-connection) | No recycle bin through a connection | accepted | confirmed | 1.13 |
| [P27](#p27-normal-terminal-after-reloading) | Normal terminal after reloading | open | confirmed | |
| [P31](#p31-a-dead-server-can-block-all-file-access) | A dead server can block all file access | solved for templates | expected | 1.30 |
| [P32](#p32-vs-code-blocks-servers-that-are-not-allowed) | VS Code blocks servers that are not allowed | accepted | confirmed | 1.30 |
| [P34](#p34-scripts-of-the-command-line-can-be-blocked) | Scripts of the command line can be blocked | accepted | expected | 1.31 |
| [P33](#p33-modules-from-a-folder-failed-in-vs-code-190) | Modules from a folder failed in VS Code 1.90 | solved | confirmed | 1.30 |
| [P30](#p30-real-company-repositories-are-untested) | Real company repositories are untested | open | expected | |
| [P28](#p28-a-second-51-ignores-the-list-of-system-modules) | A second 5.1 ignores the list of system modules | accepted | confirmed | 1.14 |
| [P29](#p29-pester-warns-without-cimcmdlets) | Pester warns without `CimCmdlets` | accepted | confirmed | 1.14 |
| [P09](#p09-registry-programdata-and-gac-are-shared) | Registry, `ProgramData` and GAC are shared | accepted | expected | |
| [P10](#p10-some-user-folders-stay-real) | Some user folders stay real | accepted | confirmed | |
| [P11](#p11-other-extensions-run-outside-the-space) | Other extensions run outside the space | accepted | expected | 3.4 |
| [P12](#p12-vs-code-is-not-supported-on-windows-server) | VS Code is not supported on Windows Server | accepted | confirmed | |
| [P13](#p13-future-windows-versions-replace-powershell-51) | Future Windows versions replace PowerShell 5.1 | accepted | confirmed | |
| [P14](#p14-51-needs-more-than-13-s-for-the-first-command) | 5.1 needs more than 13 s for the first command | solved | confirmed | 0.3 |
| [P15](#p15-51-does-not-find-its-own-commands) | 5.1 does not find its own commands | solved | confirmed | 0.3 |
| [P16](#p16-51-loads-system-modules-that-are-not-allowed) | 5.1 loads system modules that are not allowed | solved | confirmed | 1.14 |
| [P17](#p17-checksum-file-of-powershell-has-changing-encoding) | Checksum file of PowerShell has changing encoding | solved | confirmed | |
| [P18](#p18-synced-project-copy-breaks-the-editor) | Synced project copy breaks the editor | solved | expected | |
| [P19](#p19-git-distinguishes-upper-and-lower-case) | Git distinguishes upper and lower case | solved | confirmed | 1.3 |
| [P35](#p35-powershell-7-did-not-find-a-command-once) | PowerShell 7 did not find a command once | open | expected | 1.37 |
| [P36](#p36-first-test-runs-at-the-same-time-disturb-each-other) | First test runs at the same time disturb each other | solved | confirmed | 1.37 |
| [P20](#p20-programs-that-detach-themselves-survive) | Programs that detach themselves survive | solved, limits remain | confirmed | 1.9, 1.34 |
| [P37](#p37-the-guard-cannot-take-processes-of-another-program) | The guard cannot take processes of another program | accepted | confirmed | 1.35 |
| [P08](#p08-no-published-checksum-for-some-downloads) | No published checksum for some downloads | solved except for modules | confirmed | 2.1 |
| [P23](#p23-parallel-spaces-share-the-project-folder) | Parallel spaces share the project folder | solved for `clean` | confirmed | 2.2 |
| [P38](#p38-cmdexe-notices-a-new-code-page-too-late) | `cmd.exe` notices a new code page too late | solved | confirmed | 2.3 |
| [P39](#p39-private-npm-registries-with-a-login) | Private npm registries with a login | open | confirmed | 2.9 |
| [P40](#p40-the-command-py-starts-pythons-of-the-computer) | The command `py` starts Pythons of the computer | accepted | confirmed | 2.6 |
| [P41](#p41-git-in-a-space-and-the-computer) | Git in a space and the computer | settings solved, logins accepted | confirmed for settings | 2.7 |
| [P42](#p42-a-failed-start-could-block-others-of-the-same-project) | A failed start could block others of the same project | solved | cause of the wait confirmed, trigger not | 2.7 |
| [P43](#p43-a-cancelled-start-could-hang-while-unpacking) | A cancelled start could hang while unpacking | solved | confirmed | 2.7 |

## Open

### P01 New PowerShell processes see modules of the computer

Solved in M1 except for one folder.

- **5.1, solved:** every 5.1 that is started from a space, also through `cmd` or another
  program, sees only the space and the modules of Windows. Windows PowerShell adds the
  folders of the computer only if it finds its own folder in `PSModulePath`. WinSpace
  writes this folder as `...\v1.0\.\Modules`, which 5.1 does not recognize.
- **7, one folder remains:** a second PowerShell 7 or `Start-Job` also sees
  `C:\Program Files\PowerShell\Modules`, and searches it before the space. User modules
  are not visible. `powershell.config.json` in the unpacked copy did not change this.
- **Effect:** only modules that somebody installed for all users of PowerShell 7 can
  cause a conflict, and only in such child processes.
- **PowerShell 7 starts another program, and that one starts 5.1:** 5.1 can then miss
  its own commands. This is a known behaviour of Windows, also without WinSpace.

### P02 `Install-Module` in tests writes to the user profile

- **Effect:** a test could install a module outside of the space's module folder. The documents
  folder of a space is inside the space, see P10, so this mostly concerned `-Scope AllUsers` and
  redirected documents folders.
- **Cause:** the prototype blocked the command only in terminals, with a function of the same
  name. Loading PowerShellGet overwrites such a function.
- **Solution (1.15):** WinSpace blocks the commands in the lookup of commands
  (`PostCommandLookupAction`), in terminals and tests. This covers calls from modules, aliases and
  `PowerShellGet\Install-Module`. It costs about 10 to 45
  microseconds for each command, measured on Server 2022: 20,000 calls took 1.9 instead of
  1.1 seconds in 5.1, and 0.6 instead of 0.2 seconds in 7. Loops with very many calls get slower.
- **Found on the way:** the lookup is also used to only ask for a command. Pester does that for
  `Mock Install-Module`, got the blocked version and defined the mock in the wrong place. WinSpace
  therefore looks at the calling .NET method and lets such questions through.
- **Limits:** a mock whose `-ParameterFilter` does not fit calls the real command, which is not
  blocked then. Another PowerShell or runspace that a script starts does not have the block. A script
  can also set its own action. This prevents accidents, not intent.

### P03 First unknown command is slow

- **Effect:** with all system modules available, the first command that does not exist
  took 4 to 16 s in 5.1. Loading PowerShellGet and Pester in a new space once took 27 s. With PowerShell 7 or a module list it took less than 1 s. Some
  modules look for optional commands while they load, so `Import-Module` can be affected.
- **Cause:** PowerShell searches all modules, because the cache is empty. That alone costs
  only 1 to 2 s. The long times occur once per machine, probably because Windows reads the
  files from disk for the first time. See [measurements](measurements.md).
- **Decision:** accepted. Later spaces on the same machine start in 2 to 4 s although they
  are empty. Keeping the cache between spaces would break the rule that a space starts empty.
- **Still unknown:** the effect of active Defender (P04).

### P04 Start time with active Defender is unknown

- **Effect:** the measured times may be too good.
- **Cause:** real-time protection is off on the GitHub runners.
- **Next step:** manual test, then decision in 0.5.

### P05 Windows 11 and real remote connections are untested

- **Effect:** WinSpace may behave differently there.
- **Cause:** automatic tests run on Windows Server. Since 1.13 they use the VS Code server that
  Remote-SSH and tunnels use too, but with a browser on the same machine. The connection
  itself, logging in through SSH and other user rights are not part of it.
- **Next step:** part A of the [open manual tests](manual-tests.md#a-four-ways-to-work).

### P06 Shares through SSH or a tunnel

- **Effect:** a module or repository on a second server may not be reachable,
  although it works when working directly on the machine.
- **Cause:** Windows does not pass some logins on to a further server.
- **State:** modules from a share work since 1.17 and repositories in a folder since 1.18, tested on Server 2022 and 2025 with a share of
  the same machine. If a share cannot be read, the message names this possible reason. A second
  server and a real SSH session were not available for a test.
- **Next step:** E1 to E3 of the [open manual tests](manual-tests.md#e-shares-and-private-repositories).

### P07 Debugger in a space

- **Effect:** breakpoints set in the editor do not work in a space.
- **Cause:** the PowerShell extension uses its own process outside the space. Its
  documentation promises only best effort for 5.1.
- **Next step:** examine in 3.1. `Set-PSBreakpoint` and `Wait-Debugger` in the
  terminal are the alternative.

### P35 PowerShell 7 did not find a command once

- **Effect:** a space did not start: `MODULE_INVALID`, "The term 'Import-PowerShellDataFile' is not recognized".
  Seen once with 7.6.11 on Windows Server 2025, in one of many starts of the same test. The next start works.
- **Cause:** not known. The command belongs to `Microsoft.PowerShell.Utility`, which PowerShell loads automatically
  at the first use. This probably failed for a moment.
- **Change in 1.37:** WinSpace now loads this module explicitly before it reads a manifest, as it did in 5.1.
- **Open:** the failure cannot be repeated on purpose, so it is not proven that this helps. Terminals and
  tests in 7 still rely on automatic loading. If it appears there, load the module in `Enter-Space.ps1` too.

### P39 Private npm registries with a login

- **Effect:** `npm ci` cannot load packages from a registry that needs a login.
- **Cause:** a space does not see the `.npmrc` of the user profile, where npm keeps tokens, nor variables such as `NPM_TOKEN`. This
  is intended, nothing from the profile may reach a space.
- **Until then:** registries without a login work with an `.npmrc` in the project. Do not write tokens into it or into `winspace.yaml`.
- **Next step:** decide in 2.9 how a login for tools reaches a space, for example from the secret storage as for PowerShell
  repositories. The same question comes up for `pip` and NuGet.

## Accepted limitations

### P09 Registry, `ProgramData` and GAC are shared

A space separates files and variables, not Windows. If version 1 of a module stores
settings in the registry or registers DLLs in the Global Assembly Cache, version 2
in a space can be affected. Use a virtual machine if this matters.
Protection for agents and untrusted code is planned after version 1, see
[section 17](technical-plan.md#17-after-version-1-protection-for-agents-and-untrusted-code).

### P10 Some user folders stay real

`[Environment]::GetFolderPath()` returns folders inside the space for documents,
`AppData` and desktop, in 5.1 and 7 on Windows Server 2022 and 2025. Two exceptions:

- `UserProfile` returns the real profile folder. `$HOME`, `$env:USERPROFILE` and
  `os.homedir()` in Node are redirected.
- If OneDrive or a group policy has moved a folder such as documents, Windows returns that
  place. *Expected, not tested.*

### P11 Other extensions run outside the space

The terminal of the PowerShell extension and the language services see the modules
and tools of the computer. Only WinSpace terminals, tasks and tests are in a space.

### P12 VS Code is not supported on Windows Server

Microsoft excludes Windows Server in the
[requirements](https://code.visualstudio.com/docs/supporting/requirements).
WinSpace is built and tested for it anyway. Errors in VS Code itself cannot be
solved here.

### P13 Future Windows versions replace PowerShell 5.1

According to the [PowerShell team](https://devblogs.microsoft.com/powershell/?p=21040)
the next Windows release brings PowerShell 7 as the upgrade for 5.1; versions up to
26H2 keep 5.1. WinSpace cannot supply 5.1 itself and reports `TOOL_NOT_AVAILABLE`.

### P37 The guard cannot take processes of another program

- **Effect:** if a second Node process starts a program and WinSpace adds it to the guard, Windows refuses. Detached
  programs then survive. Seen in every call of a trial on both servers.
- **Cause:** Node puts each program it starts into a job object of its own. Windows allows a process in several jobs only if
  they are nested, and the job of the guard already belongs to the first Node process.
- **Consequence (1.35):** all programs of a space must be started by the process that owns it. Terminals are an
  exception that works: VS Code starts them outside of such a job. This is tested in VS Code on both servers.
- **Not tested:** terminals through real Remote-SSH, where the SSH server could use a job too. If a process cannot be added, the
  log names it.

### P40 The command `py` starts Pythons of the computer

- **Effect:** `py` in a space can start a Python that is installed on the computer, with its packages.
- **Cause:** the launcher is installed in the folder of Windows, which belongs to `PATH` of every space, and finds Pythons through the
  registry. The registry is shared, see P09.
- **Way around:** use `python`. It is always the one of the space or of `.venv`, and only there if the project lists Python.
- **How sure:** `C:\Windows\py.exe` was found from a space on both servers. That it then starts a Python of the computer
  follows from how the launcher works and was not tried.

### P41 Git in a space and the computer

- **Settings, solved, confirmed:** the file `etc/gitconfig` of MinGit includes `C:\Program Files\Git\etc\gitconfig`, so the Git of a space used the settings of
  an installed Git, for example `safe.directory` and `http.sslbackend`. Seen on both servers. WinSpace removes these lines after unpacking; a test compares the origin of
  all settings.
- **Logins, accepted, expected:** MinGit uses Git Credential Manager, which keeps logins in the credential manager of Windows. A space shares it with the
  computer, see P09. A `git push` in a space can therefore use a login that was stored outside, and the other way round. Follows from how it works; not tried.
- **Effects of the empty profile:** name and e-mail for commits are missing (confirmed). SSH keys in `.ssh` of the user and entries for `safe.directory` are not found
  either (expected). If a project folder belongs to another user, Git refuses to work in it; `git config --global --add safe.directory <folder>` under `setup` helps.
- **Git LFS** is missing in MinGit, but its settings demand it. A repository with LFS files can therefore not be cloned completely in a space. Expected; that the command
  is missing is confirmed.
- **Limit of GitHub:** checksums come from an interface that answers 60 questions per hour for each internet address. The lock file keeps the answer, so only new versions ask.

## Solved

### P43 A cancelled start could hang while unpacking

- **Seen:** the integration test stood still on Windows Server 2025, once on 2026-12-28, after `Cannot read properties of null (reading 'fd')`.
- **Cause, confirmed:** an error in yauzl 3.4.0, the library for ZIP files, reproduced with a test. Its streams of one file read one after the other. If a stream is cancelled while it waits
  for its turn, it uses a field that was already emptied. The error comes outside of any promise, and the end of the cancel is never reported.
- **Effect for users:** ending or renewing a space, or cancelling a test run, while tools are being unpacked could hang until VS Code was closed. On the command line the program
  could end with this error.
- **Solution:** each of the 8 parallel readers opens the archive itself, so nothing waits. When yauzl is updated, look whether the error was corrected there.

### P42 A failed start could block others of the same project

- **Seen:** the unit tests did not end on Windows Server 2022, once on 2026-12-28; GitHub stopped them after 30 minutes. They stood in the tests of `clean` with several spaces.
- **Cause of the wait, confirmed:** a space notes that it is preparing the project, and others wait for the end of this. If removing the folders failed, the note
  stayed until the space was deleted, and there is no time limit for this wait. A test reproduces it.
- **Trigger, not proven:** probably a file that was in use for a moment, because the tests gave up after 40 ms. The log does not contain the reason.
- **Effect for users:** only if a start failed and the folder of its space could not be deleted either. Other starts of the project then waited until that window was closed.
- **Solution:** the note is removed as soon as cleaning fails and when a space ends, before its folder is deleted. Tests now have a time limit of 5 minutes, so that such an error shows its place.

### P14 5.1 needs more than 13 s for the first command

- **Cause:** with an empty module cache, 5.1 analyses all Windows modules.
- **Solution:** load `Microsoft.PowerShell.Management` and `.Utility` by path before
  any other command. Even `New-Object` before that triggers the search. The step
  then takes about 0.05 s.
- **Details:** [measurements](measurements.md)

### P15 5.1 does not find its own commands

- **Effect:** `Get-FileHash` was unknown.
- **Cause:** the parent process was PowerShell 7 and passed on its `PSModulePath`.
- **Solution:** never pass this variable to a new process.

### P16 5.1 loads system modules that are not allowed

- **Effect:** `Get-Disk` was found although its module was not in the list.
- **Cause:** automatic loading in 5.1 also searches the Windows module folder when it
  is not in `PSModulePath`.
- **Solution:** with a list, set `$PSModuleAutoLoadingPreference = 'None'` in 5.1 and
  load the allowed modules at the start. Built into the extension in 1.14.

### P17 Checksum file of PowerShell has changing encoding

- **Effect:** the checksum was not found.
- **Cause:** `hashes.sha256` of PowerShell releases was seen in UTF-16 as well as
  UTF-8.
- **Solution:** detect the encoding by the byte order mark.

### P18 Synced project copy breaks the editor

- **Cause:** if a space works on a copy, VS Code does not find `node_modules` and
  `.venv`, and syncing can lose changes.
- **Solution:** decision 3 in the [technical plan](technical-plan.md): work in the
  project folder and remove the folders under `clean`.

### P19 Git distinguishes upper and lower case

- **Effect:** for the entry `BUILD`, Git would report no tracked files although
  `build/x` is tracked. On Windows both are the same folder, so tracked files could
  have been deleted.
- **Cause:** `git ls-files` compares paths exactly, also on Windows.
- **Solution:** ask with `:(icase,literal)`. A test on Windows covers it. The option
  `GIT_LITERAL_PATHSPECS` is not possible, because `git check-ignore` rejects it.

### P20 Programs that detach themselves survive

- **Effect:** a program started in a space kept running after the space had ended,
  and its files stayed in use.
- **Cause:** WinSpace ended a process and its children with `taskkill /T`. Windows finds
  children only while their parent still runs. If the parent has already ended, the
  connection is lost.
- **Solution (1.34):** every space has a guard, a hidden Windows PowerShell 5.1 with a job object. All
  processes of the space belong to it, and Windows ends them with the guard. This also works if
  WinSpace is ended by force. Tested with terminals, the command line and a killed owner.
- **What still survives:** programs started through WMI (seen in a trial), and probably also through services or the
  task scheduler, because these are not children of the space. A program that starts in the first
  milliseconds of a terminal can escape too.
- **Slow first start:** on a new server with many parallel tests, the guard once needed more than 15 seconds, as did
  every 5.1 at that moment (compare P03). Processes wait 15 seconds at most. The guard adds them as soon as it is ready; what they have started
  before is ended with `taskkill` as before 1.34.
- **If the guard cannot start,** for example because App Control or AppLocker restricts PowerShell, the space works as before and
  the log says so. *Expected, not tested.*
- **Virus scanners:** the script calls Windows directly, which a scanner could find suspicious. A test lets Defender
  scan the file. Whether other products or the check while it runs complain is not known.

### P21 Umlauts from PowerShell arrive damaged

- **Effect:** paths with umlauts were wrong in the output that WinSpace reads.
- **Cause:** without a visible console, PowerShell writes in the old encoding of Windows.
- **Solution:** the start script switches to UTF-8 if the output is read by a program.

### P22 5.1 terminal without PSReadLine

- **Effect:** no colors, completion menu or search in the history in a 5.1 terminal.
- **Cause:** PSReadLine 2.0.0 comes with Windows, but is in `Program Files`, where modules
  installed later are as well. A space does not offer this folder.
- **Solution:** terminals load exactly the 2.0.0 of Windows by its path. If it is missing, the
  terminal works without it. This is the only module from that folder that reaches a space.
  Test runs do not get it. The history is stored in the space.

### P24 Test runs miss the time target slightly

- **Effect:** a run takes about 4.5 to 6.5 s per version instead of 5 s (decision 12), see
  [measurements](measurements.md).
- **Cause:** not examined in detail. For 7, unpacking takes 1 to 2 s; loading packages takes
  0.4 to 0.7 s. The rest is the start of PowerShell, reading the manifest and Pester.
- **Next step:** decide in 0.5 whether the target changes or the start is examined further.

### P25 Closed terminals keep running on a server

- **Effect:** after reloading a remote window, the old space stayed and its PowerShell kept
  running.
- **Cause:** VS Code reports the terminal as closed when the window goes away, but its server
  keeps the process. WinSpace forgot the process with that report and did not end it. In a
  local window VS Code ends it itself, so the integration test did not notice.
- **Solution:** WinSpace ends such processes with the space until they have really ended. After
  a crash of the extensions, it closes the terminals of the old space before it deletes it.
  `npm run test:remote` covers both on Server 2022 and 2025.

### P26 No recycle bin through a connection

- **Effect:** profiles and templates cannot be deleted with WinSpace in a remote window.
- **Cause:** the VS Code server does not offer a recycle bin. WinSpace deletes files of the user
  only there (decision 18c).
- **Behavior:** WinSpace says so and shows the file. "Open Folder with Templates" had a similar
  problem, because the command for the file explorer does not exist in a browser; it opens a new
  window instead.

### P27 Normal terminal after reloading

- **Effect:** if the terminal panel was open, a normal terminal without the space appears after
  a reload. It can be mistaken for one of the space.
- **Cause:** VS Code fills an empty terminal panel with its default terminal. Seen in the VS Code
  server; not examined in a local window.
- **Next step:** consider opening a terminal of the space instead. The name `Space ...` and the
  prompt show the difference.

### P28 A second 5.1 ignores the list of system modules

- **Effect:** with a list under `systemModules`, a PowerShell 5.1 that is started from a space, for
  example by a script or `Start-Job`, still finds all modules of Windows. Modules that were
  installed later stay invisible.
- **Cause:** the same as in P16. Automatic loading can only be switched off inside a running
  PowerShell, not through a variable of the environment.
- **Seen:** on Server 2022 and 2025, started from 5.1 and from 7. A second PowerShell 7 keeps to the
  list, except for the folder named in P01.

### P29 Pester warns without `CimCmdlets`

- **Effect:** in PowerShell 7, Pester 6.3.0 shows "OS Information retrieval is not possible" if the
  list does not contain `CimCmdlets`. The results of tests are not affected.
- **Cause:** Pester probably asks for the version of Windows with a command of that module.
- **Solution:** none needed; listing `CimCmdlets` should avoid it, which was not tested.

### P30 Real company repositories are untested

- **Effect:** Azure Artifacts, GitHub Packages, Artifactory, ProGet or NuGet.Server could answer
  differently than expected.
- **State:** tested are the PowerShell Gallery as v2, nuget.org as v3, a small server of the tests for
  both and a folder. `test:tools` also reads a public feed of Azure Artifacts and checks that GitHub
  Packages is recognized as a repository with a login. A real login was only tried with the small server.
- **Next step:** try private feeds with an account, see E4 and E5 of the [open manual tests](manual-tests.md#e-shares-and-private-repositories).

### P31 A dead server can block all file access

- **Effect:** WinSpace could stop reacting while a share does not answer.
- **Cause:** Windows can wait up to a minute for a server. Node has four threads for file access, so
  a few such requests block all others too.
- **Solution for templates of a company (1.30):** only one request at a time, and nobody waits longer
  than 10 seconds. Shown on Linux with a pipe that does not answer; not tested with a real
  server that is switched off.
- **Open:** modules and repositories on shares do not have this limit. A start that waits for them
  probably ends only when Windows gives up.

### P32 VS Code blocks servers that are not allowed

- **Effect:** modules, repositories and templates on a share cannot be read, although the share opens in
  the Explorer. This also concerned 1.17 and 1.18.
- **Cause:** since 1.78, VS Code lets no part of it, extensions included, read from a server that is not
  in the setting `security.allowedUNCHosts`. Otherwise a project could send your Windows login to any server.
- **Why it was found late:** the tests of 1.17 and 1.18 ran in Node without VS Code, which has no such rule. The
  integration test now covers shares.
- **Behavior:** WinSpace does not work around this protection. The message names server and setting.

### P33 Modules from a folder failed in VS Code 1.90

- **Effect:** with the oldest supported version of VS Code, a space with a module that has a `path` did not
  start: `The "path" argument must be of type string`. This concerned 1.17 to 1.29.
- **Cause:** `Dirent.parentPath` does not exist in the Node 20.9 of VS Code 1.90. The types of Node 20 name
  it, so the check of types finds nothing.
- **Why it was found late:** the tests with such modules ran in Node 24.
- **Solution:** WinSpace no longer uses it. The integration test now starts a space with such a module in the
  current version and in 1.90.

### P34 Scripts of the command line can be blocked

- **Effect:** `winspace run` and `winspace test` end with a message that a script is not signed.
- **Cause:** Windows marks files from a browser. If the downloaded ZIP file is unpacked with the Explorer, its
  scripts get this mark, and the execution policy `RemoteSigned` refuses them.
- **Solution:** remove the mark from the ZIP file before unpacking, see
  [installing](command-line.md#installing). WinSpace does not switch the policy off.
- **State:** follows from the documentation of PowerShell; not seen here. The VSIX is not affected as far as known,
  because VS Code unpacks it.

### P36 First test runs at the same time disturb each other

- **Effect:** a test run ends with `Was not able to create a Pester Registry key for TestRegistry`, and all its
  tests fail. Seen in the tests of WinSpace. It could also happen with parallel profiles, windows or calls of the
  command line, above all on new CI servers.
- **Cause:** Pester creates `HKEY_CURRENT_USER\Software\Pester` at its first run for a user. It first looks whether
  the key exists and then creates it. If two runs do this at the same moment, one of them fails. The registry
  is shared by all spaces.
- **Solution:** WinSpace creates the key before it loads Pester, in a way that accepts an existing key. It is the
  same key that Pester creates and leaves behind anyway.
- **How sure:** the error was seen in two runs on new servers, and its text names the cause. It could not be repeated
  on purpose: a test that starts six first runs at once, four times, also passes without the solution. So the
  test only shows that such runs work, not that the solution is needed.

### P08 No published checksum for some downloads

- **Effect:** a bad first download would not be noticed.
- **Python and Git (decided in 2.1):** python.org and GitHub publish checksums, see section 9 of the
  [technical plan](technical-plan.md#9-tool-modules). Tried with real downloads.
- **PowerShell modules (decided in 1.18):** the first download defines the checksum in the lock file.
  NuGet v2 names a checksum, but it comes from the same server as the package, so whoever
  changes one can change both. The usual download with v3 has none at all.

### P23 Parallel spaces share the project folder

- **Effect:** starting one space could delete `node_modules` or `.venv` while another one uses it.
- **Cause:** spaces of several profiles, windows and calls run side by side, but work happens in the one
  project folder (decision 3).
- **Solution (2.2):** `clean` stops the start while another space works in the project. A profile with `clean: []` can run
  beside others (decision 25). PowerShell modules are not affected, they are inside each space.
- **What this means:** in a project with `clean`, `winspace run` does not work while VS Code has a space there, except with
  such a profile.
- **Not seen by WinSpace:** programs outside of a space, spaces of other users and those with another `winspace.root`.
- **`setup` (2.3):** another space of the project waits until it has ended. WinSpace does not know what the commands change, so it
  does not refuse them. A profile beside others needs `clean: []` and `setup: []`.
- **Open:** two profiles that need different contents of `node_modules` cannot run side by side.

### P38 `cmd.exe` notices a new code page too late

- **Effect:** `echo Grüße` under `setup` arrived damaged, in the log and in files, although `chcp 65001` ran just before in the same line.
  Programs started by the line were fine. Seen on both servers.
- **Cause:** `cmd.exe` uses the code page from the moment when it started for its own commands.
- **Solution:** a first `cmd.exe` changes the code page, a second one runs the command. The command goes through a variable
  that is inserted late, so that `&`, quotes and `%` keep their meaning. The variable `WINSPACE_COMMAND` is therefore visible to commands
  under `setup`.

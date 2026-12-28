# Solving problems

Contents: [First steps](#first-steps) · [Messages](#messages) · [Error codes](#error-codes) · [Nothing helps](#nothing-helps)

## First steps

1. **WinSpace: Show Log.** It lists the versions, every step with its time, and the output of commands. Passwords, tokens and the values under `env` are not in it, but
   names of folders and servers are.
2. **WinSpace: Check System** looks for reasons on this computer: Windows version, disk space, policies, network.
3. **WinSpace: Renew Space.** A space is disposable, so a new one is always a safe try.
4. Look into the [problem log](problems.md) for known limits.

| What you see | Likely reason |
| --- | --- |
| The first start takes long | Tools are being loaded. Later starts use the files on disk and check them again |
| Every start takes long | Virus scanners look at each unpacked file, see [P04](problems.md#p04-start-time-with-active-defender-is-unknown). The log shows which step it is |
| A command is not found in a terminal | It is a program of your computer. Only what `tools` lists and programs of Windows are in a space |
| A terminal finds modules of the computer | Its name does not start with `Space`; it is a normal terminal, see [P27](problems.md#p27-normal-terminal-after-reloading) |
| `git commit` asks who you are | Settings of your user do not reach a space, see [`tools`](configuration.md#tools) |
| A browser closes together with the space | It was started from a terminal of the space and belongs to it |
| `python` or `pip` misses packages after a new start | `.venv` is not under `clean` and still points to the old space, see [`tools`](configuration.md#tools) |
| Completion or debugging uses other versions | Extensions work outside of the space, see [P07](problems.md#p07-debugger-in-a-space) |

## Messages

| Message | What to do |
| --- | --- |
| `Install-Module is blocked in a space ...` | See [trying a module in a terminal](configuration.md#trying-a-module-in-a-terminal) |
| `winspace.lock does not match the configuration ...` | Only on the command line with `--locked`, see [CI](command-line.md#ci) |
| `... needs a login`, `... has refused the login` | Renew the space and enter it, see [logins](configuration.md#logins-for-repositories) |
| `... both need ...` | Add the named module with its source under `powershell.dependencies` |
| `... comes from a folder and needs ...` | Add the named module under `powershell.dependencies`, with `path` if it is internal |
| `... has version ..., but winspace.yaml names ...` | Correct the version, or use "Update" in the form |
| `The folder ... does not exist` | Check `path`; it is relative to the project. For shares see [working on a server](remote.md) |
| `WinSpace supports only Pester 6 ...` | Enter a version 6, for example `"6.3.0"`, and adapt the tests if necessary |
| `Tests need Pester. Add it to ...` | Add `Pester: "6.3.0"` under `powershell.dependencies` |
| `Tests loaded modules of this computer that do not belong to the space` | Something loads a module by its full path. Add it under `powershell.dependencies` and load it by its name |
| `PowerShell ... ended without a result` | A test probably called `exit`; look at the output of the run |
| `VS Code blocks servers that are not allowed yet` | See [servers for shares](configuration.md#servers-for-shares) |
| `The templates of your company in ... cannot be read` | Spaces work without them. Check the network, see [templates](company-rules.md#templates) |
| `... is blocked by a rule of your company` | Remove the entry or ask the contact in the message. See [rules for companies](company-rules.md) |
| `This version of WinSpace does not support: ...` | Remove the entry for now, see the [state of development](configuration.md) |
| `must be in quotes: "3.1"` | Write the version you mean in quotes, for example `"3.10.11"` |
| `must be an exact version such as ...` | Give all parts of the version |
| `Unknown entry "...". Did you mean "..."?` | Correct the name |
| `"powershell" needs a version under "tools.powershell"` | Add `tools: { powershell: ["5.1"] }` |
| `The repository "..." is not listed` | Add it under `powershell.repositories` or correct the name |
| `can have either "path" or "repository", not both` | Decide on one source |
| `Unknown placeholder` | Only `${project}` and `${space}` exist |
| `cannot be cleaned`, `was not cleaned` | See [clean](configuration.md#clean) |
| `The setup command "..." failed with exit code ...` | Look at the output in the log and try the command in a terminal of the space, see [setup](configuration.md#setup) |
| `A command must be on one line` | Use several entries, `&&` or a script |
| `... because another space works in this project` | End it, or use a profile with `clean: []`, see [clean](configuration.md#clean) |

## Error codes

Every error of WinSpace has a stable code. The [JSON](command-line.md#json) of the command line contains it.

| Code | Meaning | What to do |
| --- | --- | --- |
| `ARCHIVE_INVALID` | A download is damaged or contains forbidden names | Delete it under "Spaces and Storage" and start again. If it stays, the source has a problem |
| `BLOCKED_BY_COMPANY` | A rule of the company forbids a module, source or version | Remove the entry or ask the contact in the message, see [rules](company-rules.md) |
| `CHECKSUM_MISMATCH` | A download is not the file that the lock file or the publisher names, or there is no usable checksum | **Do not continue until the reason is known.** Compare with the publisher. Change the lock file only if the new file is right |
| `CLEAN_REFUSED` | A folder under `clean` may not be deleted. Nothing was deleted | Read the reason: ignore the folder in Git, install Git or list it under `tools`, or end the other space, see [`clean`](configuration.md#clean) |
| `CONFIG_INVALID` | `winspace.yaml` or a profile has an error | Correct the marked line |
| `DELETE_REFUSED` | A rule for safe deletion is not met. Nothing was deleted | Read the reason in the message. A folder of WinSpace may have been replaced by a link |
| `DOWNLOAD_FAILED` | Network, proxy, disk or an address that does not answer | Check the connection and `HTTPS_PROXY`, then start again. If GitHub names its limit, wait up to an hour |
| `FILE_EXISTS` | A profile, template or module would overwrite a file | Choose another name |
| `LOCK_INVALID` | The lock file is damaged or from a newer version | Restore it from Git |
| `LOCK_OUTDATED` | With `--locked`: the lock file does not fit the configuration | Start once without `--locked` and commit the file, see [CI](command-line.md#ci) |
| `MODULE_CONFLICT` | Modules need versions that exclude each other | Change one of the versions in the message |
| `MODULE_INVALID` | A package, folder or manifest is not a usable module | Read the reason in the message |
| `MODULE_NOT_AVAILABLE` | A module under `systemModules` does not exist here | Check the name; some belong to a server or a Windows feature |
| `MODULE_NOT_LISTED` | A module that is needed must be named by you | Add it as the message says, see [`dependencies`](configuration.md#dependencies) |
| `MODULE_VERSION_MISMATCH` | A folder contains another version of the module | Correct the version, or use "Change Version" |
| `MODULES_DIFFER` | The space contains other modules than expected | Start again. If it stays, another program changes the space |
| `NOT_SUPPORTED` | A valid entry that is not built yet | Remove it for now |
| `REPOSITORY_LOGIN` | A login is missing or was refused | Renew the space and enter it, see [logins](configuration.md#logins-for-repositories) |
| `RULES_INVALID` | Rules of the company cannot be read. No space starts | Tell the administrator |
| `SETUP_FAILED` | A command under `setup` failed | Look at its output in the log, see [`setup`](configuration.md#setup) |
| `SPACE_BUSY` | Files are still in use, or a space does not react | Try again. What remains is deleted at a later start |
| `SPACE_NOT_FOUND` | A space of `winspace start` does not exist any more | Start a new one |
| `TEMPLATE_UNAVAILABLE` | Templates of the company cannot be read. Spaces start without them | Check the network |
| `TEST_RUN_FAILED` | Tests are missing, or PowerShell ended without a result | Look at the output of the run; a test may have called `exit` |
| `TOOL_NOT_AVAILABLE` | A program or script does not exist in the space | Add the tool under `tools`, or check the path |
| `VERSION_NOT_FOUND` | A tool or module does not exist in this version | Take a version that the message or the suggestions in the editor name |

If a policy such as AppLocker blocks a program, WinSpace has no code of its own for it yet; the message of Windows is in the log.

## Nothing helps

Open an [issue](https://github.com/harpf/WinSpace/issues) with the version of Windows, the way you work (locally, SSH, tunnel), the
message and the log. Remove names of servers and folders that nobody should see: the repository is public.

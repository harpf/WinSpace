# Manual test for M0 (work package 0.4)

The [checklist in "Working on a server"](remote.md#checklist) uses the new extension and answers
the same questions. Use that one; this page stays only until the prototype is removed.

Uses the prototype, whose messages are in German. Use a test server, not a
production system. Repeat the steps for each row of the result table.

## Preparation

1. Install `ps-space.vsix`: Extensions, `...`, "Install from VSIX". With Remote-SSH
   or a tunnel, connect first, so that it is installed on the server.
2. Create an empty folder, open it and trust it.
3. Command palette: "PS Space: Projekt einrichten". Enter a name for a new module.
4. Set `"powershell7": "7.6.11"` in `psspace.json` if another version is there.

## Steps

| No. | Step | Expected |
| --- | --- | --- |
| 1 | Open a space with 5.1, then with 7 | Prompt starts with `[Space PS ...]`, green line "Space bereit". Note the seconds. |
| 2 | `Get-Greeting Welt` | `Hallo Welt` |
| 3 | `$env:PSModulePath -split ';'` | Only the space and Windows or PowerShell folders |
| 4 | `Set-Content $env:TEMP\x.txt 1`, press `Ctrl+Alt+R`, `Test-Path $env:TEMP\x.txt` | `False` |
| 5 | Run all tests in the Test Explorer | Passed in both versions |
| 6 | Close all space terminals, look at `%LOCALAPPDATA%\psspace\spaces` | Folder is empty |
| 7 | Only remote: open a space, interrupt the network for one minute, reconnect | Terminal is still usable |
| 8 | Open a space, end VS Code in the Task Manager, open the project again | The old folder is removed |

## Result

| Way | Windows version | Defender active | Seconds 5.1 / 7 | Failed steps |
| --- | --- | --- | --- | --- |
| Windows 11, local | | | | |
| Server, directly | | | | |
| Server, Remote-SSH | | | | |
| Server, Remote Tunnels | | | | |

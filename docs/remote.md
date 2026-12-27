# Working on a server

WinSpace runs where the project is. With Remote-SSH and Remote Tunnels, that is the server:
the extension, the spaces, the archives and all processes are there. Your computer or
browser only shows the window.

## Setting up

1. Connect with VS Code, through Remote-SSH, a tunnel or `https://vscode.dev`.
2. Install WinSpace **after** connecting, so that it is installed on the server.
3. Open the folder of the project on the server and trust it.

`winspace.root` and `winspace.allowHttpFor` belong to the server: set them in the tab "Remote"
of the settings.

## What happens to the space

| Event | Space and terminals |
| --- | --- |
| Connection is interrupted and comes back | Stay, with everything that runs in them |
| Window is closed or the browser tab is closed | End at once |
| Window is reloaded | End; the reloaded window gets a new, empty space |
| Connection does not come back, client crashes or is switched off | Stay until VS Code on the server gives up, normally after 3 hours, then end |
| Extensions on the server crash | VS Code starts them again; WinSpace closes the old terminals, deletes the old space and creates a new one |
| Server restarts | The next start of WinSpace deletes what is left |

The 3 hours are a rule of VS Code. Its server has the option
`--reconnection-grace-time` in seconds. If you do not want to wait, connect from another window
and end the space under "Spaces and Storage".

## Differences to working directly

- **Deleting profiles and templates:** WinSpace deletes your files only to the recycle bin.
  VS Code has none through a connection, so WinSpace tells you to delete the file yourself.
- **Open Folder with Templates** opens a new VS Code window, because the file explorer of Windows
  would open on the server.
- **A terminal without `Space` in its name** can appear after reloading a window: VS Code opens
  its normal terminal if the panel was visible. It works outside of the space.
- **Form in the browser:** VS Code loads the frame of such pages from the internet
  (`vscode-cdn.net`). If that is blocked, use the text view.
- **Allowed servers:** `security.allowedUNCHosts`, see [servers for shares](configuration.md#servers-for-shares), belongs
  to the server here: use the tab "Remote" of the settings. Then stop the VS Code server ("Remote-SSH: Kill VS Code
  Server on Host") and connect again.
- **Shares:** a module on a network share can be missing through SSH or a tunnel although it works
  at the server itself, because Windows does not pass every login on. Copy the module to the server
  in this case. The same can happen to the [templates of a company](company-rules.md#templates). See P06 in the [problem log](problems.md).
- **Logins for repositories:** VS Code keeps its secret storage on the side of the client, not on the
  server. From another computer or browser, WinSpace asks again. In a browser, "Delete Stored Login" is
  recommended on computers that you share with others.

## Server Core

WinSpace has no known obstacle there. In the Server Core images of Microsoft for 2022 and
2025, the tests with real downloads pass, and a space starts in the VS Code server with a
browser on another computer. A complete Server Core machine has not been tested, and VS Code
cannot be used directly on it.

## Checklist

The automatic test uses the real VS Code server and a browser on both Windows servers, but
no real SSH connection or tunnel, and no Windows 11. This checklist covers the rest. It takes
about 15 minutes for each way. Use a test machine.

Preparation: install `winspace.vsix` as described above, open an empty folder, trust it, run
"WinSpace: Create winspace.yaml" and choose a new module with 5.1 and 7.

| No. | Step | Expected |
| --- | --- | --- |
| 1 | Wait until the status bar shows WinSpace without a turning icon; "WinSpace: Show Log" | "Space ... is ready"; note the seconds of all steps |
| 2 | "WinSpace: Open Terminal" with 5.1, then with 7 | Name starts with `Space`; note the seconds until the prompt appears |
| 3 | `Get-Module -ListAvailable` | No modules that you installed on the machine yourself |
| 4 | Run all tests in the Test Explorer | Passed in both versions |
| 5 | In the terminal `$x = 1`. Only remote: interrupt the network for one minute, reconnect, then `$x` | `1` |
| 6 | "Developer: Reload Window", then look at `%LOCALAPPDATA%\winspace\spaces` on the machine | Exactly one folder, with a new name |
| 7 | Close the window, wait 10 seconds, look again | Empty |
| 8 | Only if you use modules from a network share: add one with "WinSpace: Add PowerShell Module from Folder" or with `path` in the text and renew the space | The space starts; if not, note the message |
| 9 | Open the project, end VS Code in the Task Manager (remote: on the client), open it again | A space starts; remote, the old one may stay for up to 3 hours |
| 10 | Only if you have a repository with a login: add it under `powershell.repositories` with a module, renew the space, enter the login, renew again | Asked once, the module loads both times; if not, note service and message |
| 11 | On the machine itself, with the [command line](command-line.md#installing) in the same project: `winspace test`; then `winspace run -c "Start-Sleep 60"` and press Ctrl+C | All tests pass; after Ctrl+C the folder `spaces` contains only the space of VS Code |

| Way | Windows version | Defender active | Seconds: space / 5.1 / 7 | Failed steps |
| --- | --- | --- | --- | --- |
| Windows 11, local | | | | |
| Server, directly | | | | |
| Server, Remote-SSH | | | | |
| Server, Remote Tunnels | | | | |

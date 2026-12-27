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
no real SSH connection or tunnel, and no Windows 11. The steps for these are in part A of the
[open manual tests](manual-tests.md#a-four-ways-to-work).

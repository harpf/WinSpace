# How a space works

A space is **not a container in the sense of Docker**. There is no image, no
virtual machine, no background service and no process that represents the space.
It consists of three things:

1. a new, empty folder,
2. a set of environment variables that point into it,
3. ordinary Windows processes that are started with these variables.

The space exists as soon as the folder is complete. Processes come and go in it.

If a project has several [profiles](configuration.md#profiles), each has its own space. They
can run side by side and share only the project folder.

## Session

Planned behaviour, see the [technical plan](technical-plan.md#7-lifecycle).

```mermaid
sequenceDiagram
    actor U as User
    participant V as VS Code
    participant E as WinSpace (extension host)
    participant D as Disk
    participant P as PowerShell process
    U->>V: opens trusted project
    V->>E: activates extension
    E->>D: reads winspace.yaml, deletes leftovers
    E->>D: checks archives, downloads missing ones
    E->>D: creates space folder, unpacks tools
    E->>P: starts process for modules and setup
    P->>D: loads packages into the space
    P-->>E: ends, exit code 0
    Note over E,D: Space is ready. No process is running.
    U->>V: opens a terminal
    V->>P: starts powershell.exe or pwsh.exe with the space's variables
    P->>P: sets PSModulePath, loads the module
    U->>V: closes the project
    E->>P: ends all processes
    E->>D: moves folder to trash, deletes it
```

## Test run

```mermaid
sequenceDiagram
    participant E as WinSpace (extension host)
    participant D as Disk
    participant P as PowerShell process
    E->>D: creates new folder, copies the module
    E->>P: starts process (hidden)
    P->>D: loads Pester and dependencies
    P->>P: runs the tests
    P->>D: writes result.json
    P-->>E: ends
    E->>D: reads the result, deletes the folder
```

## What isolates and what does not

| Separate for each space | Shared with Windows |
| --- | --- |
| Tools, modules, packages | Kernel, services, installed programs |
| User folders through variables, `TEMP` | Registry, `C:\ProgramData` |
| Module and package caches | Network, ports, credentials |
| Environment variables, `PATH` | User rights |

Through Remote-SSH or Remote Tunnels nothing changes: the extension host, the
folder and all processes are on the server. Only the window is on the client.
[Working on a server](remote.md) describes what happens when the connection ends.

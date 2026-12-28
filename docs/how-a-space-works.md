# How a space works

A space is **not a container in the sense of Docker**. There is no image, no
virtual machine and no background service. It consists of three things:

1. a new, empty folder,
2. a set of environment variables that point into it,
3. ordinary Windows processes that are started with these variables.

The space exists as soon as the folder is complete. Processes come and go in it.

A hidden `powershell.exe`, the *guard*, runs beside it from beginning to end and needs about 90 MB. It does no work. Windows
ends **everything that was started in the space** as soon as the guard ends, also programs that no longer belong to a terminal, and
also if VS Code crashes. This includes a browser or an editor that you open from a terminal of the space. Start such
programs outside of it if they should stay open. Exceptions are in [P20](problems.md#p20-programs-that-detach-themselves-survive).

If a project has several [profiles](configuration.md#profiles), each has its own space. They
can run side by side and share only the project folder.

Each call of the [command line](command-line.md) creates a space for one command and deletes it afterwards.
Only `winspace start` leaves one behind for [several calls](command-line.md#several-calls-in-one-space), with a hidden Node process that owns it.

## Session

What happens between opening and closing a project. Details are in the [technical plan](technical-plan.md#7-lifecycle).

```mermaid
sequenceDiagram
    actor U as User
    participant V as VS Code
    participant E as WinSpace (extension host)
    participant D as Disk
    participant P as Processes of the space
    U->>V: opens trusted project
    V->>E: activates extension
    E->>D: deletes spaces of ended windows
    E->>E: reads winspace.yaml, checks rules of the company
    E->>D: checks downloaded tools, loads missing ones
    E->>D: creates the folder, unpacks only the listed tools
    E->>P: starts the guard
    E->>D: removes the folders under clean
    E->>D: loads PowerShell modules into the space
    E->>P: runs the commands under setup, one after the other
    E->>D: writes winspace.lock if something is new
    Note over E,P: The space is ready. Only the guard is running.
    U->>V: opens a terminal or runs a task
    V->>P: starts the program with the variables of the space
    U->>V: closes the project
    E->>P: ends all processes, the guard last
    E->>D: moves the folder to trash, deletes it
```

## Test run

Once for each version of PowerShell, or for each combination of the [test matrix](configuration.md#testmatrix). Such a space contains only
PowerShell and the modules: no Node or Python, no `clean` and no `setup`.

```mermaid
sequenceDiagram
    participant E as WinSpace (extension host)
    participant D as Disk
    participant P as Processes of the space
    E->>D: creates a new folder, unpacks PowerShell 7 if needed
    E->>P: starts the guard
    E->>D: loads Pester and dependencies, copies the module
    E->>P: starts PowerShell without a window
    P->>P: runs the tests in the project folder
    P->>D: writes the report
    P-->>E: ends
    E->>D: reads the report, deletes the folder
```

## Extended flow

Green parts with solid borders are built. Yellow parts with dashed borders are planned for after version 1, see
[section 17 of the technical plan](technical-plan.md#17-after-version-1-protection-for-agents-and-untrusted-code). Until then there is no choice and
everything runs with your rights.

### Windows computer

```mermaid
flowchart TD
    V["VS Code<br/>terminals and tests"]:::built --> C
    L["Command line<br/>scripts, agents"]:::built --> C
    C["Check winspace.yaml and<br/>rules of the company"]:::built --> P
    P{"Choose protection"}:::planned
    P --> N["None<br/>your rights"]:::built
    P -.-> A["MXC<br/>chosen folders and addresses"]:::planned
    P -.-> B["Windows Sandbox<br/>virtual machine"]:::planned
    N --> S
    A -.-> S
    B -.-> S
    S["Create an empty space, run commands or tests"]:::built --> R["Show the result, or write JSON and JUnit<br/>Delete the space"]:::built
    classDef built fill:#e1f5ee,stroke:#0f6e56,color:#04342c
    classDef planned fill:#faeeda,stroke:#854f0b,color:#412402,stroke-dasharray:4 3
```

### Windows Server

```mermaid
flowchart TD
    V["VS Code<br/>directly, SSH or tunnel"]:::built --> C
    L["Command line<br/>Forgejo, ScriptRunner, agents"]:::built --> C
    C["Check winspace.yaml and<br/>rules of the company on the server"]:::built --> P
    P{"Choose protection"}:::planned
    P --> N["None<br/>your rights"]:::built
    P -.-> A["Account with few rights"]:::planned
    P -.-> B["Virtual machine<br/>through vCenter"]:::planned
    N --> S
    A -.-> S
    B -.-> S
    S["Create an empty space, run commands or tests"]:::built --> R["Show the result, or write JSON and JUnit<br/>Delete the space"]:::built
    classDef built fill:#e1f5ee,stroke:#0f6e56,color:#04342c
    classDef planned fill:#faeeda,stroke:#854f0b,color:#412402,stroke-dasharray:4 3
```

With Windows Sandbox or a virtual machine, the space is created inside of it and not on the computer itself.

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

# WinSpace

Disposable development environments for Windows, driven from VS Code. A project
describes its tools, dependencies and setup in `winspace.yaml`; opening the
project creates a fresh space from it.

## Status

The repository holds no product code yet. Two prototypes exist outside of it and
are to be merged here:

- **PS Space**: VS Code extension (plain JavaScript) with PowerShell scripts.
  Creates and deletes spaces, runs Pester through the Test Explorer.
- **modenv**: Go CLI. Downloads pinned tools, verifies SHA-256, writes a lock file.

Update this section and add build and test commands as soon as code lands.

## Requirements

- Native Windows only. Never depend on WSL, Linux, Docker or admin rights.
- A space always starts empty. Nothing from an earlier session or from the
  user's profile may reach it: no module caches, no `PSModulePath` entries, no
  leftover packages, no `TEMP` files.
- Windows PowerShell 5.1 and PowerShell 7 are both first-class.
- General purpose: PowerShell is one tool module beside Node, Python, Go and Git.
- `winspace.yaml` is the only configuration file. WinSpace can generate it.
- WinSpace is not a security sandbox. Never describe it as one.

## Open decisions

Ask before building on either answer:

- Whether verified tool archives may be kept on disk between spaces. Packages
  from npm, pip and the PowerShell Gallery are always downloaded again.
- Whether a space works on a copy of the project, so that `node_modules` and
  `.venv` do not stay behind in the project folder.
- Whether the CLI stays in Go or its logic moves into the extension.

## Planned layout

- `extension/` VS Code extension
- `cli/` command line tool
- `schema/` JSON schema for `winspace.yaml`
- `examples/` sample projects, also used by the tests
- `docs/` user documentation

## Working rules

- Code, comments, commit messages and documentation are in English.
- Work on a branch; do not commit to `main` directly.
- Pin exact versions and verify checksums of everything WinSpace downloads.
- Delete only inside a space's own folder, and never follow links while deleting.
- Setup commands run project code: only run them in a trusted VS Code workspace.
- Say so when something was not tested on Windows. Linux results do not cover
  Windows PowerShell 5.1.

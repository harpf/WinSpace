# WinSpace

Disposable development environments for Windows, driven from VS Code. A project
describes its tools, dependencies and setup in `winspace.yaml`; opening the
project creates a fresh space from it.

## Status

`extension/` holds the new extension. It checks `winspace.yaml`, creates a space with
PowerShell 5.1, 7, modules from the Gallery, a folder or other repositories, Node, Python and Git for each profile, opens terminals in
it and runs Pester tests in spaces of their own. A generator proposes `winspace.yaml` for
PowerShell projects. All settings
are built; a tool with `x-planned` in the schema would stop the start with `NOT_SUPPORTED`. The command line `winspace` (`src/cli/`) offers `check`, `test`, `run` and `exec` without VS Code,
and `start`, `list` and `end` for a space that serves several calls.
`examples/` holds sample projects.

Done: 0.1 to 0.3, 1.1 to 1.37, 2.1 to 2.7. Next: 2.11.
Open: 0.4, a manual test by the project owner, see
`docs/manual-tests.md`, part A. Its result can change decision 2, so tools are
unpacked only in `placeTools` in `space.ts`. Work on packages one at a time and in order.

Commands, in `extension/`:

- `npm ci --ignore-scripts`, `npm run check`, `npm run lint`, `npm test`
- `npm run test:tools` downloads real tools
- `npm run test:integration` starts a real VS Code
- `npm run test:remote` starts the VS Code server and a browser
- `npm run package` builds the VSIX

The workflow `CI` runs them on both Windows servers for pull requests and `main`, `Real
sources` runs `test:tools`. `Clean up` deletes old runs, builds, caches and releases.

## Requirements

- Native Windows only. Never depend on WSL, Linux, Docker or admin rights.
- Platforms: Windows 11 and Windows Server 2022 and 2025, x64. On servers the
  extension must work directly, through Remote-SSH and through Remote Tunnels,
  including browser clients.
- A space always starts empty. Nothing from an earlier session or from the
  user's profile may reach it: no module caches, no `PSModulePath` entries, no
  leftover packages, no `TEMP` files.
- Windows PowerShell 5.1 and PowerShell 7 are both first-class.
- General purpose: PowerShell is one tool module beside Node, Python and
  Git. Go follows after version 1.
- Users configure `winspace.yaml` and optional profiles `winspace.<name>.yaml` that contain
  only the differences. WinSpace can generate `winspace.yaml` and writes the lock files itself.
- WinSpace is not a security sandbox. Never describe it as one. Protection for agents and untrusted code
  comes after version 1 (section 17 of the plan); do not build anything for it before.

## Decisions

`docs/technical-plan.md` is binding. Ask before deviating from it, and record
changed decisions there. In short:

- One space per profile, shared by its terminals and tasks. Profiles run side by side. Test
  runs get their own space.
- Tool archives stay on disk after verification and are unpacked for every
  space. Packages are always downloaded again.
- Work happens in the project folder. Folders under `clean` are removed at start.
- Workflows use `windows-2022` and `windows-2025`, not `windows-latest`.
- Extension and command line are written in TypeScript and share `src/core`. Logic belongs there, not in
  `src/cli` or `src/vscode`.
- The JSON, options and exit codes of the command line are used by other programs. Do not change their meaning;
  describe additions in `docs/command-line.md`.
- Tasks run in a pseudoterminal owned by WinSpace, not as VS Code process tasks.
- `winspace.yaml` accepts exact versions only.
- `powershell.testMatrix` applies only to tests, never to terminals. Each combination is a space of its own (`matrix.ts`).
- Only the newest generation of Pester is supported, at the moment 6.x.
- `powershell.systemModules` is `all` or a list. With a list, nothing else may be
  available except the three core modules.
- PowerShell modules come from the Gallery, other repositories (NuGet v2, v3, folder)
  or a path. Never fall back from a named source to the Gallery. Credentials only
  in VS Code secret storage; the command line takes them from variables named by `--login`.
- Names of modules with `path` or an own `repository` are internal: never send them to the
  Gallery on WinSpace's own initiative. This includes what such a module needs.
- Logins (`logins.ts`) are sent only to the host of their address and never written anywhere but the
  secret storage. `activate` returns its `Api` only outside of production, because every extension
  can read it.
- Tools that are not built yet have `x-planned` in the schema; `unsupported` in `prepare.ts` reads it from there.
- Tools must not read settings of the computer. Check this with the real tool on Windows, see P41.
- `Install-Module` and similar commands are blocked through the lookup of commands in
  `Enter-Space.ps1`. `Install-SpaceModule` only asks; the extension loads the module.
- Text is the default view of `winspace.yaml`, the form is an option. Both must always work.
- Views and dialogs only edit `winspace.yaml` and profiles, through `edit.ts`. They store no
  settings of their own.
- Remote windows have no recycle bin and no file explorer: check `vscode.env.remoteName`.
- Every space has a guard (`guard.ts`, `Guard.ps1`), a hidden 5.1 with a job object. Processes of a space start only through
  `run` or as a terminal and are added with `space.track`. A guard that does not start never stops a space.
- A kept space (`kept.ts`) is used only by calls that name it. Its keeper starts all programs itself, see P37. Tests never use it.
- Tools are optional (decision 27). A space contains only what `tools` lists; never require or add Node, Python or Git.
- Tasks run through `runTask` in `tasks.ts` and read their command from the file at each start; they never make a space outdated.
- Commands under `setup` run through `runSetup` in `setup.ts`, one line each. `shellCommand` is the only place that starts `cmd.exe` for them.
- `clean` runs only through `projectUse.ts` and never while another space works in the project (P23). Test runs do not clean.
- A window never ends processes or deletes spaces of another running window.
- Rules of a company (`rules.ts`) hold for every way to load something. New sources need an
  entry in `sources.ts`, a mirror and a check. Unreadable rules stop every start.
- Templates of a company (`companyTemplates.ts`) are only read, never written. Access to shares needs a
  time limit and must not run in parallel, see P31.
- VS Code blocks servers outside of `security.allowedUNCHosts`. Never work around this; test shares in the
  integration test, not only in Node, see P32.
- Messages are in English; German follows in M4. No telemetry.

## Planned layout

- `extension/` VS Code extension
- `policies/` group policy template for administrators
- `schema/` JSON schema for `winspace.yaml`
- `examples/` sample projects, also used by the tests
- `docs/` technical plan and user documentation, overview in `docs/README.md`

## Working rules

- `docs/configuration.md` describes every setting. Change it together with the schema
  and mark what is only planned. `docs/development.md` lists which documents belong to which change; add every
  version to `CHANGELOG.md`. `docs.test.ts` checks links, error codes, commands, rules and source files.
- Code, comments, commit messages and documentation are in English.
- Work on a branch; do not commit to `main` directly.
- Pin exact versions and verify checksums of everything WinSpace downloads.
- User files (profiles, templates) go to the recycle bin only, and only on request.
- Delete only inside a space's own folder or `clean` entries that pass the checks
  in the plan. Never follow links while deleting.
- Setup commands run project code: only run them in a trusted VS Code workspace.
- Read `docs/problems.md` before working on a part it covers. Record every new
  problem there in the same pull request, including how sure the cause is.
- Add what only a person can test to `docs/manual-tests.md` in the same pull request.
- Say so when something was not tested on Windows. Linux results do not cover
  Windows PowerShell 5.1.

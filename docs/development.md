# Development guide

## Where is what

| Path | Content |
| --- | --- |
| `extension/src/core/` | Logic without VS Code |
| `extension/src/cli/` | [Command line](command-line.md): `arguments.ts` reads the call, `main.ts` carries it out, `start.ts` handles spaces for several calls, `index.ts` connects it with the process |
| `extension/src/vscode/` | Everything that uses the VS Code API |
| `extension/test/unit/` | Tests that run in Node |
| `extension/test/integration/` | Test that runs in a real VS Code |
| `extension/test/machine/` | Tests that change settings of the whole computer. They run after the others, never beside them |
| `extension/test/remote/` | Test in the VS Code server with a browser |
| `schema/` | JSON schema for `winspace.yaml`, source for checks and completion |
| `examples/` | Sample projects; `Real sources` runs their tests in all profiles |

| File in `src/core/` | Purpose |
| --- | --- |
| `config.ts` | Reads and checks `winspace.yaml` and profiles, returns the settings or problems with position |
| `projectPath.ts` | Rules for paths in the project |
| `delete.ts` | The only place that decides what may be deleted |
| `removeTree.ts` | Deletes a folder without following links |
| `git.ts` | Asks Git whether a folder is ignored or tracked: the one of the computer, otherwise the one of the space |
| `http.ts` | Downloads over HTTPS with redirects and time limit |
| `store.ts` | Loads archives, checks them and keeps them on disk |
| `unpack.ts` | Unpacks ZIP files and refuses dangerous names |
| `lock.ts` | Reads and writes `winspace.lock`; decides whether an entry can be used |
| `session.ts` | States of a project's space: start, renew, cancel, end |
| `prepare.ts` | All steps from `winspace.yaml` to a usable space |
| `profiles.ts` | Files of profiles and templates, list of known projects |
| `profileSchema.ts` | Derives the schema of profiles |
| `generator.ts` | Proposes `winspace.yaml`, creates a new module; built-in versions to raise with releases |
| `inventory.ts` | Lists spaces and downloads, asks other windows to end a space |
| `assist.ts` | Finds suggestions and explanations for a position in unfinished YAML |
| `form.ts`, `formTypes.ts` | Content of the form and its changes to the text |
| `edit.ts` | Changes single entries of a YAML file and keeps the rest |
| `gallery.ts` | Searches the PowerShell Gallery |
| `updates.ts` | Compares versions with the newest ones |
| `rules.ts` | Reads the rules of a company and checks configurations against them |
| `companyTemplates.ts` | Reads the templates of a company without ever waiting long for a share |
| `shares.ts` | Explains why a share cannot be read |
| `sources.ts` | Public addresses that rules can replace |
| `systemCheck.ts` | Looks for reasons why spaces do not work on a computer |
| `pester.ts` | Runs Pester in a test space and reads its report |
| `matrix.ts` | Combinations of the test matrix and the configuration for each of them |
| `testFiles.ts`, `junit.ts` | Finds test files and writes results for CI servers |
| `coverage.ts` | Adds up the coverage of several versions and writes it as Cobertura |
| `moduleCopy.ts` | Copies the module of the project into a test space |
| `space.ts` | Creates and ends spaces, removes leftovers |
| `minGit.ts` | Git as a tool of a space, newest version |
| `python.ts` | Python as a tool of a space, newest versions |
| `node.ts` | Node as a tool of a space, versions with long-term support |
| `tasks.ts` | Runs the command of a task and prepares its output for a terminal |
| `setup.ts` | Runs the commands under `setup` with `cmd.exe` |
| `projectUse.ts` | `clean` at a start, and which spaces work in the same project |
| `kept.ts` | Spaces for several calls of the command line: the process that owns one, and the calls |
| `guard.ts` | Ends programs that have detached themselves, together with `scripts/Guard.ps1` |
| `processes.ts` | Runs programs in a space and ends them with their children |
| `powershell.ts` | Finds PowerShell, builds its start arguments, reads manifests |
| `modules.ts` | Chooses versions and loads PowerShell modules |
| `folderModules.ts` | Modules with a `path`: finds, copies and checks them |
| `loadedModules.ts` | Sorts the modules of a test run by where they come from |
| `moduleRequests.ts` | Answers `Install-SpaceModule` from terminals |
| `logins.ts` | Asks for logins of repositories and sends them only to their address |
| `repositories.ts` | Finds packages in the Gallery, NuGet v2 and v3 and folders |
| `systemModules.ts` | Offers only the listed modules of Windows and PowerShell |
| `versions.ts`, `nuspec.ts` | Version rules and package descriptions |
| `environment.ts` | Builds the variables of a space |
| `errors.ts` | Errors with stable codes |

| File in `src/vscode/` | Purpose |
| --- | --- |
| `extension.ts` | Commands, status bar, settings |
| `projects.ts` | Folders with a `winspace.yaml`, one session per profile, messages |
| `assist.ts` | Suggestions and explanations in the editor |
| `form.ts` | Opens the form as an editor |
| `files.ts` | Duplicates, renames and deletes profiles and templates |
| `modules.ts` | Dialogs to add, change and remove modules |
| `create.ts` | Dialog of "Create winspace.yaml" |
| `tests.ts` | Pester in the Test Explorer |
| `browser.ts` | View with profiles, projects and templates |
| `terminals.ts` | Terminals in spaces |
| `tasks.ts` | Tasks of VS Code in a pseudoterminal |
| `logins.ts` | Asks for logins and keeps them in the secret storage |
| `diagnostics.ts` | Marks errors in `winspace.yaml` |

`extension/src/webview/` holds the page of the form. It runs in a browser without Node and has
its own `tsconfig.json`. It imports only types.

`extension/scripts/` holds the PowerShell scripts that run in a space. They contain ASCII
characters only, because 5.1 reads other files wrongly.

| Script | Purpose |
| --- | --- |
| `Enter-Space.ps1` | Start of every terminal and test: module path, modules, blocked commands, `Install-SpaceModule` |
| `Invoke-InSpace.ps1` | Runs a script or text for `winspace run` |
| `Invoke-Tests.ps1` | Runs Pester and writes the report |
| `Read-Manifest.ps1` | Reads the manifest of a module |
| `Guard.ps1` | Holds the job object that ends everything in the space |

## Adding a tool

Node (`node.ts`), Python (`python.ts`) and Git (`minGit.ts`) are the pattern:

1. Source and checksum go into the technical plan, section 9. Without a published SHA-256, ask the owner first.
2. A file in `src/core/` with one function that finds address and checksum for an exact version, one that returns the folders for `PATH` and the variables, and
   one that names the newest versions.
3. An entry in `OPTIONAL_TOOLS` in `prepare.ts`. A space without the entry in `winspace.yaml` must contain and load nothing of it (decision 27).
4. The address in `sources.ts`, a rule for a mirror in `rules.ts` and in `policies/`.
5. Schema: the entry with its description; without `x-planned` it is available. Suggestions in `assist.ts`.
6. Unit tests, and a test in `test/tools/` with the real download, on servers where the tool is also installed: list its settings and paths, and make sure that none belongs to
   the computer. An example in `examples/`, if the tool is the basis of a project.
7. The documents under [documentation](#documentation).

## Documentation

| Change | Documents |
| --- | --- |
| Setting, command, message | [configuration.md](configuration.md), [troubleshooting.md](troubleshooting.md), [getting-started.md](getting-started.md) if beginners need it |
| Command line | [command-line.md](command-line.md) |
| Rule of a company | [company-rules.md](company-rules.md) and `policies/` |
| Flow or architecture | [technical-plan.md](technical-plan.md), [how-a-space-works.md](how-a-space-works.md) |
| Every package | [work-packages.md](work-packages.md), [CHANGELOG.md](../CHANGELOG.md), `README.md`, `extension/README.md`, `.claude/CLAUDE.md`, and [manual-tests.md](manual-tests.md) for what only a person can test |
| Problem that cost time | [problems.md](problems.md) |

`docs.test.ts` fails if a link leads nowhere, or if an error code, a command of the extension, a rule or a source file is missing in the documents.

## Commands

Needs Node 24.5 or later (22.18 or later also works, except for the integration test). Run in
`extension/`:

| Command | Purpose |
| --- | --- |
| `npm ci --ignore-scripts` | Install exactly the versions of the lock file |
| `npm run check` | Check types |
| `npm run lint` | Check style and rules |
| `npm test` | Unit tests; `WINSPACE_PWSH` names a PowerShell 7 outside of `PATH` |
| `npm run test:tools` | Tests with real downloads; behind a proxy set `NODE_USE_ENV_PROXY=1` |
| `npm run test:integration` | Build and test in a downloaded VS Code; `VSCODE_VERSION` selects another version |
| `npm run test:remote` | Test in a downloaded VS Code server with Chrome or Edge; `SERVER_PATH` and `BROWSER_PATH` name own copies |
| `npm run build` | Bundles the extension and, in `dist/cli`, the command line |
| `npm run package` | Build `winspace.vsix` |

To try the package: Extensions, `...`, "Install from VSIX". Every run of the workflow
`CI` also offers the VSIX for download as `winspace-vsix`, and the command line as `winspace-cli`, for 14 days at most. Only the 5 newest builds stay.

## Automatic tests

| Workflow | When | What |
| --- | --- | --- |
| `CI` | pull requests and `main`; a new commit cancels the checks of the old one | Types, lint and unit tests on Windows Server 2022, 2025 and Linux; on Windows also VS Code in the current version and 1.90, and the remote test |
| `Real sources` | every night, pull requests that change `src/core/`, `src/cli/`, `scripts/` or `examples/` | Real downloads on both servers |
| `Clean up` | every Sunday, or by hand | Deletes old runs, builds, caches and releases; a pull request that changes it only shows what would happen |

Windows 11, real SSH connections and tunnels are not tested automatically. The remote test uses
the same VS Code server as both, with a browser as client and a proxy that cuts the connection.
Its parts are in `extension/test/remote/`; `probe/` is a small extension that looks at VS Code
from inside.

## Changing a setting of `winspace.yaml`

1. Technical plan, because it is binding. New settings need the agreement of the owner.
2. `schema/winspace.schema.json`
3. Types and, if the schema cannot express a rule, `checkRules` in `config.ts`
4. Tests in `config.test.ts`
5. [Configuration reference](configuration.md)

A test fails if a setting of the schema is missing in the reference or if one of its
examples is not valid.

## Way of working

- One [work package](work-packages.md) after the other, each on a branch with a pull
  request. `main` receives nothing directly.
- Problems that cost time go into the [problem log](problems.md) in the same pull request.
- Rules for Claude Code are in `.claude/`.

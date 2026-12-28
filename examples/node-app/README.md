# Example: Node application

A small program in TypeScript. Node does not have to be installed on the computer: WinSpace loads the version named in
`winspace.yaml` for this project only.

1. Install WinSpace, open **this folder** in VS Code and trust it. The space starts by itself: it removes
   `node_modules` and `dist` and runs `npm ci`.
2. Run "WinSpace: Run Task" and choose `test` or `build`.
3. Run "WinSpace: Open Terminal" and try `node --version` or `npm start`.
4. Press `Ctrl+Alt+R` for an empty space with newly installed packages.

| File | Purpose |
| --- | --- |
| `winspace.yaml` | The environment: version of Node, folders to remove, setup and tasks |
| `winspace.lock` | Written by WinSpace: address and checksum of Node. It belongs in the repository. |
| `package-lock.json` | Written by npm: exact versions and checksums of the packages |
| `src/` | The program and its tests |

- **Git on the computer,** or `git` under `tools`, is needed here, because WinSpace asks it before removing the folders under `clean`. Without `clean`,
  it is not.
- Without VS Code: `winspace exec -- cmd /d /c npm test`, see the [command line](../../docs/command-line.md).

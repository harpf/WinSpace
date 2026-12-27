# Example: PowerShell module

A small module that reads and writes settings files, developed for Windows PowerShell 5.1 and
PowerShell 7 at the same time.

1. Install WinSpace, open **this folder** in VS Code and trust it. The space starts by itself.
2. Run "WinSpace: Open Terminal" and choose a version. The module of the project is there:

   ```powershell
   Set-Setting -Path $env:TEMP\app.conf -Name host -Value example.org
   Get-Setting -Path $env:TEMP\app.conf
   ```

3. Run the tests in the Test Explorer. Each version gets a fresh space.
4. Press `Ctrl+Alt+R` for an empty space. The file in `TEMP` is gone.

| File | Purpose |
| --- | --- |
| `winspace.yaml` | The environment: both versions of PowerShell, the module, its tests and Pester |
| `winspace.minimal.yaml` | Profile with almost no system modules. Switch with `Ctrl+Alt+W`. |
| `winspace.lock`, `winspace.minimal.lock` | Written by WinSpace: addresses and checksums of the downloads. They belong in the repository. |
| `SettingsFile/` | The module |
| `tests/` | Tests with Pester |

Without VS Code, for example on a CI server: `winspace test` in this folder, see the
[command line](../../docs/command-line.md).

**What to try:** remove `-Encoding UTF8` in `SettingsFile.psm1` and run the tests again. They still
pass in 7, but fail in 5.1.

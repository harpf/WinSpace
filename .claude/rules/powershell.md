---
paths:
  - "**/*.ps1"
  - "**/*.psm1"
  - "**/*.psd1"
---

# PowerShell

- Scripts must run in Windows PowerShell 5.1 and PowerShell 7. Avoid 7-only
  syntax: `??`, `?.`, ternary, `&&`, `||`, `ForEach-Object -Parallel`.
- Save scripts with non-ASCII characters as UTF-8 with BOM. 5.1 reads UTF-8
  without BOM as ANSI.
- Set `PSModulePath` inside the started process too. PowerShell 7 adds folders at startup.
  For 5.1 use `windowsModules()`, never the normal spelling of its folder, see P01.
- Scripts in `extension/scripts/` contain ASCII only.
- Never pass the host's `PSModulePath` to a process. 5.1 fails with the one of 7.
- In 5.1 load `Microsoft.PowerShell.Management` and `Microsoft.PowerShell.Utility`
  by path before the first command. Otherwise an empty cache costs 13 s or more.
- 5.1 loads system modules automatically even outside of `PSModulePath`. Only
  `$PSModuleAutoLoadingPreference = 'None'` prevents this.
- Start processes with `-NoProfile`.
- Do not use `Install-Module` in a space: it writes to the real user profile.
- Enable TLS 1.2 before downloading in 5.1.
- Keep paths short. 5.1 can fail beyond 260 characters.
- Tests use Pester 5. Do not leak helper variables or preference variables into
  the scope the tests run in.

---
paths:
  - "extension/**"
---

# VS Code extension

- Keep space logic in modules that do not import `vscode`, so it can be tested
  without an editor.
- Create terminals with `strictEnv: true` and pass only allow-listed variables
  from the host.
- Keep `untrustedWorkspaces.supported` set to `false`.
- Delete the session's space when the session ends and a test space when its run
  ends. Clean up leftovers of crashed sessions on activation.
- Do not modify the project's `.vscode` files.
- Keep runtime dependencies to a minimum and justify each new one.

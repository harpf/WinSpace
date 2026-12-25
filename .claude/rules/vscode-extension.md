---
paths:
  - "extension/**"
---

# VS Code extension

- Only `src/vscode/` may import `vscode`. Everything in `src/core/` is tested without
  an editor.
- Delete files only through `src/core/delete.ts`.
- `schema/winspace.schema.json` is the source for checks and completion. Rules it cannot
  express are in `checkRules` in `src/core/config.ts`. Change plan, schema and tests
  together.
- Node runs the TypeScript files directly in tests: no enums, namespaces or parameter
  properties, and imports end in `.ts`.
- Create terminals with `strictEnv: true` and pass only allow-listed variables
  from the host.
- Keep `untrustedWorkspaces.supported` set to `false`.
- Delete the session's space when the session ends and a test space when its run
  ends. Clean up leftovers of crashed sessions on activation.
- Do not modify the project's `.vscode` files.
- Keep runtime dependencies to a minimum and justify each new one.

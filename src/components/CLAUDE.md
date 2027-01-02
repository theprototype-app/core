# src/components: rules

Component rules sit with their logic, by topic.

- They are path-scoped files in `.claude/rules/<topic>.md`. Each starts with a `paths:` list and loads by itself when a matching file is read.
- An agent without that mechanism: grep the `paths:` lists in `.claude/rules/*.md` for the component's file name, then read that rule file before changing it.
- Every component is also covered by `.claude/rules/svelte.md` (runes, stores, actions) and `.claude/rules/css-layout.md` (layout, z-index).
- `hud/`, `menu/` and `menu/connect/` have their own `CLAUDE.md`.

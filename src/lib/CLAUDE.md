# src/lib: rules

This folder is flat (hundreds of modules), so it has no rule list of its own.

- Its rules are path-scoped files in `.claude/rules/<topic>.md`. Each starts with a `paths:` list and loads by itself when a matching file is read.
- An agent without that mechanism: grep the `paths:` lists in `.claude/rules/*.md` for the file name, then read that rule file before changing the file.
- Subfolders with their own `CLAUDE.md` are listed in `AGENTS.md`. The module SDK rules are in `src/lib/sdk/CLAUDE.md`.

## Writing a rule
- **A new rule goes in the rule file that owns the code (or the subfolder's `CLAUDE.md`), not here.** Add the file to that rule's `paths:` list when it is new.
- **One bullet per rule: the rule, why, then the file and symbol.** No line numbers, lane ids, dates or history.

# CLAUDE.md: theprototype.app

The shared guide for every agent is `AGENTS.md`; it is imported here, so both load at the start of a session.

@AGENTS.md

## Claude Code in this repo

- **Rules load by path.** A folder's `CLAUDE.md` loads when you read a file in that folder, and a
  `.claude/rules/<topic>.md` file loads when you read a file its `paths:` list matches. You do not need to read
  them up front. When a rule you expected did not load, grep for it (the command is in `AGENTS.md`).
- **Skills:** `e2e-verify` before you run or write an e2e suite; `peer-feature` before you add anything that
  replicates to peers.
- **Subagents** (`.claude/agents/`): `replication-reviewer` after a change to shared state or the wire,
  `wording-checker` after a change to text people read, `e2e-triager` for a red suite. They report; they do not
  edit.
- **Hook** (`.claude/settings.json`): after an edit to a guidance file, `scripts/claude-hook-guidance.cjs` runs the
  size and paths check and tells you what is over. Fix it in the same turn.
- **Read small.** Find the place with grep, then read the range you need. Many files in `src/lib` and
  `src/components` are thousands of lines long.
- Personal or machine settings go in `.claude/settings.local.json` (not committed), never in `.claude/settings.json`.

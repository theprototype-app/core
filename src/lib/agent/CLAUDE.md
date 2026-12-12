# AI tools: rules

Rules for the tools the connected AI uses are path-scoped files in `.claude/rules/`. They load by themselves when a matching file is read (otherwise grep their `paths:` lists for the file name).

- `.claude/rules/ai-consent.md`: confirm gates, grants, plan first, mass delete, ask-once preferences, trust, call identity. **Read it before adding any tool that asks the person or changes a device setting.**
- `.claude/rules/ai-scene-tools.md`, `ai-mesh-tools.md`, `ai-animation-tools.md`, `ai-app-tools.md`, `ai-flow-tools.md`: the tool families.
- `.claude/rules/ai-voice.md`: spoken replies, hands-free. `.claude/rules/reference-images.md`: how the AI sees and traces a reference image.
- Sweep and loft tools: `src/lib/loft/CLAUDE.md`. The connector listing (short form, byte budget): `tools/agent/CLAUDE.md`. Suite rules for agent tools: `tests/e2e/CLAUDE.md`.

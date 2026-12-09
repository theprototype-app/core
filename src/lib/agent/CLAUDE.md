# src/lib/agent: guidance for agents

Rules for the tools the connected AI uses are kept by topic in `src/lib/guidance/`. Read the topic before you change a tool
(grep it for the tool, action or file name first; read only the entry you need).

- `src/lib/guidance/ai-consent.md`: confirm gates, grants, plan first, mass delete, ask-once preferences, allow everything, trust and its duration, call identity. Read this before adding any tool that asks the person or changes a device setting.
- `src/lib/guidance/ai-scene-tools.md`: game tools, arrange, property paths, history, data-first reads, re-reads, scene check.
- `src/lib/guidance/ai-animation-tools.md`: timeline, clips and keys, style and story, tours, rig, characters.
- `src/lib/guidance/ai-mesh-tools.md`: UV, mesh words, the edit-mesh session, live edits. Sweep and loft: `src/lib/loft/CLAUDE.md`.
- `src/lib/guidance/ai-app-tools.md`: node editors, play, layouts, the small voice, performance, files, the interface tree, the assistant hand-off.
- `src/lib/guidance/ai-voice.md`: spoken replies, hands-free.
- `src/lib/guidance/reference-images.md`: how the AI sees and traces a reference image.
- `tools/agent/CLAUDE.md`: the connector listing (short form, byte budget). `tests/e2e/CLAUDE.md`: suite rules for agent tools.

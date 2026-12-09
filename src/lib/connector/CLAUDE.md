# src/lib/connector: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Take-over press is one-shot
Files: `src/lib/connector/connector.js:265` (`TAKE_OVER_MS`), `src/lib/connector/connector.js:227` (`takeOverAt`), `src/lib/connector/connectorStore.js`
- One tab per account holds the connector. A second tab's [Use this tab] press sets `takeOverAt`; the plain switch never takes over.
- The press is one-shot: it answers one replace question of its own attempt, is cleared when the attempt ends (connected / idle / closed / error) and on Disconnect, and is never older than `TAKE_OVER_MS` (30 s).
- Suite: vitest `connectorTakeOver`; e2e `connector-ai-building`. The card, its wording and the ui_tree refusal: see src/components/menu/connect/CLAUDE.md, "The 'AI building' card (ConnectClaude)".

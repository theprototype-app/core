# src/lib/connector: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Take-over press is one-shot
Files: `src/lib/connector/connector.js:265` (`TAKE_OVER_MS`), `src/lib/connector/connector.js:227` (`takeOverAt`), `src/lib/connector/connectorStore.js`
- One tab per account holds the connector. A second tab's [Use this tab] press sets `takeOverAt`; the plain switch never takes over.
- The press is one-shot: it answers one replace question of its own attempt, is cleared when the attempt ends (connected / idle / closed / error) and on Disconnect, and is never older than `TAKE_OVER_MS` (30 s).
- Suite: vitest `connectorTakeOver`; e2e `connector-ai-building`. The card, its wording and the ui_tree refusal: see src/components/menu/connect/CLAUDE.md, "The 'AI building' card (ConnectClaude)".

## `where_are_users` people fields
Files: `src/lib/connector/peopleCore.js`, `src/lib/connector/whereAreUsers.js:183` (`addPeopleFields`), `src/lib/connector/connector.js:122` (`youOf`)
- Pure rules: `src/lib/connector/peopleCore.js` (imports nothing). Store reads: `addPeopleFields` in `whereAreUsers.js`.
- kind = userdata slot 6 only. role = youOf's words: `host` iff no sessionHost for the person, or the peer is sessionHost; with no rolesInfo everyone else is `guest`.
- device = peerFacts.device or peerHands active. scene = peerScenes row, elsewhere via elsewhereThan. mode = peerPlayModes / isLocked === true.
- holding = the lockedObjects winner by holderOf (the person's own row uses selectedObjects), at most 8, then holdingMore. `dataNote` on every answer.
- peerScenes is loaded beside whereAreUsers (like throughCamera).
- In a look-only (read scope) connection `status` gives the same people list: you only, plus `otherPeople` as a count.

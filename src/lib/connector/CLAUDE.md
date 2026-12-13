# Connector: rules

The link between this tab and the person's AI app. Tool rules load from `.claude/rules/ai-*.md`.

## Take-over
- **Only the [Use this tab] press takes over; the plain switch never does.** One tab per account holds the connector; the press sets `takeOverAt`. (`connector.js`)
- **The press is one-shot.** It answers one replace question of its own attempt, is cleared when the attempt ends (connected, idle, closed, error) and on Disconnect, and is never older than `TAKE_OVER_MS`. (`connector.js`)
- Suites: unit `connectorTakeOver`; e2e `connector-ai-building`. The card: `src/components/menu/connect/CLAUDE.md`.

## `status {users: true}` people fields
- **Keep `peopleCore.js` pure: it imports nothing.** Store reads live in `addPeopleFields`. (`whereAreUsers.js`)
- **`kind` is the roster row's own word (userdata slot 6), never the name.** A peer that calls itself an AI with no kind on its row is a person. (`peopleCore.js`: `kindOf`)
- **`role` uses `youOf`'s words.** `host` only if the person has no sessionHost or the peer is sessionHost; with no rolesInfo everyone else is `guest`. (`connector.js`: `youOf`)
- **`holding` is the lockedObjects winner by `holderOf`, at most 8, then `holdingMore`.** The person's own row uses `selectedObjects`. Every answer carries `dataNote`.
- **A look-only (read scope) connection gets you only, plus `otherPeople` as a count.**

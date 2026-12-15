# Connect components: rules

The Connect pill, its drawer and the "AI building" card.

## The "AI building" card
- **Keep the card, its switch and its label out of the interface tree.** `uiTree.refusedHere(el, root)` is asked by `show {action: "point"}` and the guide-mark resolver, so a node moved into the card is refused too. (`ConnectClaude.svelte`: `data-tree-skip`; `src/lib/ai/uiTree.js`: `refusedHere`)
- **Keep the phrase "turn on AI building" equal in three places.** The card, the AI's instructions and the cloud worker's own words must match; unit `catalog.test` asserts the phrase. (`tools/agent/src/catalog.js`)
- **The [Use this tab] press is the person's confirm.** One tab per account holds the connector; a second tab switched on stays off until that press, with no dialog. Take-over rules: `src/lib/connector/CLAUDE.md`.
- **Use the same kit Toggle in the card and in Settings.** Both write one switch. (`src/components/menu/settings/ConnectedAppsSettings.svelte`)
- Suites: unit `connectorTakeOver`, `connectorAppName`, `uiTree108`; e2e `connector-ai-building`, `connector-window`, `connector-relay`, `connector-ui-tree-108` (they connect through `tests/e2e/connectorFake.cjs`).

## The pill and drawer
- **Close an overlay under the pill with `<svelte:window onpointerdown>`, excluding the toggle.** A viewport-sized `position: fixed` click-catcher cannot work: `.connect-wrap`'s `translateX(-50%)` makes it the containing block for fixed descendants. (`ConnectInfoDrawer.svelte`)
- **Hide viewport toasts with CSS while the drawer shows them.** Their timers must keep running. (`toastsInDrawerOnly`, `connectDrawerOpen`)
- **Keep the pill's width stable and the status in the drawer header.** The pill shows the host in a disabled input; the server indicator lives in the drawer, with an amber dot on the chevron when `peerServerStatus.didFallback`.
- **The invite `~srv` server override is session-only and never falls back.** (`src/lib/peerServer.js`: `parseInviteHash`, `applyInviteServerOverride`)

# src/components/menu/connect: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## The "AI building" card (ConnectClaude)
Files: `src/components/menu/connect/ConnectClaude.svelte:17`, `src/lib/connector/connectorStore.js:61` (`onRest`), `src/components/menu/settings/ConnectedAppsSettings.svelte`, `src/lib/ai/uiTree.js:103` (`refusedHere`), `tools/agent/src/catalog.js:213`
- The AI window's card is an "AI building" switch for this tab, for any AI app: one set of steps with an app pick (the public links live in `src/lib/connector/connectorLinks.js`). The same kit Toggle sits in Settings > AI (`ConnectedAppsSettings.svelte`, `#connected-apps-switch`).
- One tab per account: a second tab switched on stays off and says 'On in another tab. The AI builds there.' + [Use this tab]. That press is the person's confirm (no dialog) and the tab left says 'Moved to another tab'. Take-over rules: see src/lib/connector/CLAUDE.md, "Take-over press is one-shot".
- Before a grant the line reads 'On in this tab · waiting for your AI app' (`onRest`).
- Tier never: the switch, its `<label data-tree-skip>` and the whole card are no ui_tree node. `uiTree.refusedHere(el, root)` (skipped / own facts / an ancestor with a refused id) is asked by `point_at` and the guide-mark resolver, so a node moved into the card is refused too.
- The AI's instructions (`tools/agent/src/catalog.js`) say 'turn on AI building'; `catalog.test` asserts the phrase, and the Worker's own words (cloud worker-mcp) must equal it.
- The `connector-*` suites connect through `tests/e2e/connectorFake.cjs`.
- Suites: vitest `connectorTakeOver`, `connectorAppName`, `uiTree108`; e2e `connector-ai-building` (two tabs), `connector-window`, `connector-relay`, `connector-ui-tree-108` (section 2c).

## The Connect pill and drawer
Files: `src/components/menu/connect/Connect.svelte:757`, `src/components/menu/connect/ConnectInfoDrawer.svelte:231` (`data-state`), `src/components/menu/Toasts.svelte`, `src/lib/peerServer.js:237` (`parseInviteHash`)
- The pill has three states (`data-state` idle/pending/connected): idle = dial + blue Connect; pending = amber Cancel; connected = green `Connected · <host>` + red Disconnect.
- A chevron opens one tabbed drawer (`ConnectInfoDrawer`: Info/Rooms/Toasts; Session, Server with ping + discovery, the `drawerSlot` cloud mount) flush under the pill; the pill squares its bottom corners when open.
- The drawer is pinnable (`connectDrawerPinned`: the tab bar stays when the body is collapsed).
- Connection status lives in the drawer tab-header, not the pill. The pill keeps a stable width via a gray disabled input showing the host ("Connected to <host>" / "Hosting").
- There is no always-on server indicator: it is in the drawer, with an amber dot on the chevron when `peerServerStatus.didFallback`.
- `peerServer.js` carries the invite `~srv` param helpers (`inviteServerParam` / `parseInviteHash` / `applyInviteServerOverride`): session-only, never falls back.
- Stores: `connectDrawerOpen`, `connectDrawerTab`, `connectDrawerPinned`, `toastsInDrawerOnly`, `showRoomsButton`, `showLocalObjects`.
- Toast routing: viewport toasts are hidden via CSS (timers keep running) when the drawer is open or `toastsInDrawerOnly`; the Toasts tab shows live toasts; the bell keeps history.
- Toasts are `.tp-toast` cards (dark, close x, underline link actions, an `autoDismiss` action).
- Roles UI: a per-peer role dropdown in the Users popover next to Watch (via `rolesInfo`), a name tooltip and a scrollable list. The connection-request toast is an on-scheme card (View only / Editor access / Reject).
- Connect state derives from `$peers.openedPeers`: see src/lib/guidance/network.md, "Connection state and the shared dial".

## Close an overlay under the Connect pill with a window listener
Files: `src/components/menu/connect/ConnectInfoDrawer.svelte:213`
- A viewport-sized `position:fixed` click-catcher cannot work there: `.connect-wrap`'s `translateX(-50%)` makes it the containing block for fixed descendants. Close the ConnectInfoDrawer on an outside click via `<svelte:window onpointerdown>`, excluding the toggle.
- Svelte's `slide` animates height, not transform, so the pill's centering survives it.

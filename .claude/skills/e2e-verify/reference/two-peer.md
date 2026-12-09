# Two-peer and three-peer recipes

Reference for the `e2e-verify` skill: read the part you need (grep the bold rule or the suite name), not the whole file. Older notes say `window.__stores`: that object is gone, read it as the test facade `window.__tp.test.v1`, reached from Node with `h.t(page)` (see `tests/e2e/CLAUDE.md`).

## Two-peer flow (real replication)

Use `https://theprototype.app:5173/` — hosts-mapped to 127.0.0.1; the `.app` hostname
makes peerjs use the **public cloud** (localhost tries ws://localhost:9001 and fails).
**NOTE (2026-07-24)**: the `theprototype.app` hosts mapping is currently COMMENTED
OUT in `etc/hosts`, so two-peer suites are env-gated locally — re-enable the mapping
(or gate the block behind an env flag, as `connect-states.test.cjs` does with
`TWO_PEER=1`) to run them.
**Still commented out as of 2026-08-18, and you do not need it**: point `APP_URL` at
`https://localhost:PORT/` and pass `PEER_CONFIG` for the self-hosted box, and
three-peer suites connect fine. Reaching for the `.app` hostname while that line is
commented resolves the REAL public IP and every page load dies on
`net::ERR_CONNECTION_TIMED_OUT` — which looks like a dead dev server, not a DNS
answer, so check the hosts file before restarting anything:

```powershell
$env:APP_URL='https://localhost:5201/'
$env:PEER_CONFIG='{"mode":"custom","custom":{"host":"peerjs.theprototype.app","port":443,"path":"/peerjs","secure":true}}'
npm run e2e -- hud-sync
```
`helpers.connect(B, A)` does: fill peer id → Connect → Approve on A → ~9s settle.
Late joiners: connect a third context AFTER mutations, assert handshake state arrived
(objects/nodes/annotations/joints/module state/env/music/handmodel/custom defs).
Voice: launch with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`.
**B→A messaging works** since #12 (the adopted-inbound-conn fix) — tests may drive
mutations FROM the joiner (peer move streams, claims). When a suite needs the
dual-module-instance split collapsed, `freshReload(peer)` BEFORE `connect` and
re-read the id (`peer.id = await …peers.subscribe…peer.id`) — a reload mid-mesh
drops the P2P session.

## 21-B traps (2026-08-19)

- **A synthesized wheel dispatched ON `window` cannot test a capture-phase
  claim.** At the TARGET, capture and bubble listeners run in REGISTRATION
  order, so a handler that wins by being registered in the capture phase never
  gets to be first. Dispatch on the CANVAS, where a real wheel starts. Measured:
  41 events leaked into walking speed as a 6.4x faster walk when dispatched on
  window, and zero when dispatched on the canvas.
- **Author a graph through `flowGraphs` AND `flowNodes`.** They mirror both
  ways; writing one leaves the other stale and the stale side can be pushed back
  over it (an earlier section's nodes returned while the new edges stayed).
  Build edge ids the canonical way too —
  `e-<source>[.<sourceHandle>]-<target>[.<targetHandle>]` — or they do not
  survive a reconcile once a peer joins.
- **A BACKGROUND page is rAF-throttled to a few frames a second**, and
  `bringToFront()` does not always help with three contexts open (measured 5
  samples in 1.24 s either way). Anything that lives in the frame loop —
  interpolation, per-frame overlays — cannot be measured by sampling a watching
  peer. Assert the MECHANISM instead and leave the look to a real machine.
- **A fixed `waitForTimeout` after a key press is a race once a peer is
  connected**: the same read saw 0.50 at ~700 ms and 3.36 at ~850 ms. Wait for
  the thing.
- **Creating an object SELECTS it, and `selectedObject` is sticky**, so the
  handshake pushes it to a joiner as a LOCK — a fixture that then tries to grab
  it is correctly refused. Deselect AFTER connecting.
- **A two-peer suite cannot `h.connect(A, B2)` when A is already in a session**
  (its connect input is gone). Dial from the newcomer.



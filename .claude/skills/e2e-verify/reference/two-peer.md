# Two and three peers: rules

Suites with two or three real pages: signalling, who dials, late joiners, replicated graphs. The build-side checklist for a replicated feature is the `peer-feature` skill.

## Signalling

- **A two-peer red is signalling until proven otherwise.** Re-run with `PEER_CONFIG` before believing it or bisecting.
- **On a localhost `APP_URL` the default mode dials a local signalling server on port 9001.** With none running, every two-peer suite dies inside `h.connect` waiting for the Approve button: several unrelated suites red at once on that line is this, not the diff.
- **`PEER_CONFIG` seeds the peer-server setting of every page.** Either a custom server (the JSON example at the top of `helpers.cjs`), or `{"mode":"local"}` with the loopback server from `tests/e2e/localSignal.cjs` (`ensureSignalServer()`; `lock-dragrow-sync` is the model).
- **Stress and sweep runs bring their own signalling.** Flooding a shared server is abuse and makes other runs red.

## Who dials, who hosts

- **`h.connect(from, to)`: `from` dials, `to` approves and is the host.** `to` holds `sessionHost === null` and is the writer for anything host-gated: assert gates against the right page. A reload of `to` re-links by itself.
- **A newcomer dials in: `h.connect(C, A)`.** A page already in a session has no dial field.
- **The host approves outside play mode.** Leave play with `h.leavePlay(peer)` before a late joiner dials.
- **Reload before connecting, not during.** `h.freshReload(peer)` gives one consistent module graph; seed persisted state before it and session-only stores after it.
- **Wait on the wire, not on a sleep.** `h.caughtUp(from, to)` returns once `to` has processed everything `from` sent; `h.eventuallyAfter(from, to, fn, predicate, label)` polls from that moment.

## What must be covered

- **Connect a third page after the mutations and assert the handshake state arrived.** Objects, nodes, annotations, joints, module state, environment, music, hand models, custom definitions.
- **Drive mutations from the joiner as well as from the host.**
- **Voice suites launch with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`.**

## Selection and locks

- **Deselect after connecting.** Creating an object selects it and the selection is sticky, so the handshake pushes it to the joiner as a lock and the joiner's grab is refused, correctly.
- **A peer's edit of an object the other page has selected is refused by the lock gate.** "Lock while selected" is the default: call `lockControl.letGoOf(uuids)` first when the row means the edit to land.

## Replicated graphs

- **A graph built with `flowNodes.set()` has not been sent.** Only the `nodesHandler` entry points broadcast; node sync heals later, so the peer's value is off by a little, now and then. Push with `nodesHandler.sendNodes(peerId)`, poll the peer for your node ids, and keep that as a `premise:` check.
- **Author a graph through both `flowGraphs` and `flowNodes`.** They mirror each other; the stale side can be pushed back over the new one.
- **Build edge ids the canonical way: `e-<source>[.<sourceHandle>]-<target>[.<targetHandle>]`.** Other ids do not survive a reconcile once a peer joins.
- **Wipe a shared fixture on every peer and push after each write.** A peer that still holds the old graph sends it back.

## Measuring across pages

- **A background page is rAF-throttled to a few frames a second.** `bringToFront()` does not reliably help with three contexts: anything in the frame loop (interpolation, per-frame overlays) cannot be sampled on a watching peer. Assert the mechanism.
- **Compare two pages from samples taken together.** Two sequential evaluates are apart by a frame or more: use `Promise.all`, or compare clocks read in one task per page.
- **A fixed wait after a key press is a race once a peer is connected.** The same read differs between 700 and 850 ms: wait for the value.

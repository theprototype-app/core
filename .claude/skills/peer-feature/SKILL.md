---
name: peer-feature
description: Checklist for adding a feature, message type or module that must stay in sync between connected peers in theprototype.app. Covers the sync model choice, what must not replicate, the wire path, late joiners, cleanup, undo, UI entry points, the AI tool line and two-peer verification.
---

# Adding a replicated feature to theprototype.app

Everything a person does must be visible to the people connected to them. Every pattern named here
exists in the code: copy the implementation the rule names. This file is the checklist; the cases
behind each step are in `reference/` next to it, and the wire rules are in the guidance files.

| You need | Read |
|---|---|
| The replication golden rules | root `CLAUDE.md` |
| Dispatch, handshake, rate limits, wire version, locks | `src/lib/guidance/network.md` (grep the entry heading) |
| Each checklist step in full, with the bugs that shaped it | `reference/checklist-detail.md` |
| Local, player-set, derived and play-substate state | `reference/state-kinds.md` |
| VR panels, and the module side (world api, `userData.play`) | `reference/vr-and-modules.md`, `src/lib/guidance/modules-sdk.md`, `MODULES.md` |
| How to prove it with two pages | the `e2e-verify` skill |

## 1. Does it need a message at all?

Ask these in order and stop at the first yes.

- **Is it extra settings on an object?** Put it on `userData.<feature>`. Replication, sessions,
  autosave, prefabs and GLTF extras then come for free (`userData.physics` is the reference).
- **Is it derived, or true only for this viewer?** Keep it local: a writable and a local updater, no
  message type, pruned when a peer leaves (`networkQuality.js`). Layout, selection highlight, camera
  position and quality settings are local.
- **Can every peer work the view out from data that already replicates?** Replicate the data and
  decide the view locally. "Everyone's camera moves on Start" needs no camera message: the press and
  the game state already travel.
- **Is it state built from short pulses?** A peer that was not listening must be able to rebuild it:
  see "derived from stamps" in `reference/state-kinds.md`.

## 2. Which sync model?

- **Deterministic.** Peers compute the same result from replicated inputs and the synced clock
  (`moduleSDK.runtimeNow()`). Only inputs travel: node data, a seed, a press time. Seeded randomness
  only (`mulberry32`), no `Math.random()`, no accumulation in effects (compute from `base` and `time`).
  References: flow effects, script nodes, the dungeon module (`{op:'generate', seed}`).
- **Authoritative.** One peer simulates and sends results as plain messages; the others apply them.
  References: physics (the initiator steps the world), pong (the spawner owns the ball), the car module
  (every peer sends inputs, only `api.physics.isInitiator()` applies them). Use it when the simulation
  cannot be deterministic, and guard against two authorities.

## 3. Checklist

1. **State** lives in a store (`src/stores/*`) or a module-level writable, keyed by uuid or id, and is
   plain data. Large numeric payloads travel as raw bytes (`new Float32Array(arr).buffer`): a plain
   array of about 40,000 numbers overflows the packer's stack and the send vanishes without an error
   (`meshgeo` is the reference).
2. **A local mutation function applies, then broadcasts:** `get(peers)?.send({ type: 'mything', ... })`
   (`annotationsHandler` is the pattern).
3. **A receive case** in `peerHandler.svelte.js` `conn.on('data')`. The applier never re-broadcasts.
   The first dispatch line is the capability gate (`canApply`); keep it first. A new message type that
   the connection or handshake cannot live without goes in `ALWAYS_ALLOWED` in `cloudHooks.js`.
4. **Late joiners.** Add a `getmything` request to `sendHandshake()` and a full-state reply that
   retries until `conn.open` (`sendNodes`, `sendJoints`); a bare `setTimeout` send is dropped before
   the channel opens. Singleton state pushes with a `changedAt` stamp, latest wins, one message type
   per singleton, and the stamp is monotonic per key. A symmetric pull needs a fixed direction or two
   drifted peers swap forever. Growing an existing record needs no new message: carry the whole
   object, run one `normalize*()` at every store boundary, and have editors spread the base record so
   a field from a newer peer survives.
5. **Where it lives in the scene.** Children of `objectsGroup` replicate, are listed and anyone edits
   them. Scene-root groups with a fixed `name` are local or derived: rebuild them from state, and call
   `registerInteractiveGroup(name)` if they take clicks. Four paths carry per-object state and do not
   share a serializer (peer object sync, autosave, sessions and `.tpscene`, prefabs): check your field
   on each.
6. **Cleanup** when a peer leaves, in `commandsHandler.handleDisconnected`. A per-peer map of your own
   is cleared in both teardown paths of `peerHandler`: `onConnClose` and `leaveSession`.
7. **Undo**, when it changes the scene: `history.registerHistoryKind(kind, apply)`. The applier replays
   the normal replicated action and learns the direction by identity (`state === entry.before`), not
   from a flag.
8. **Limits.** A stream of messages respects the receiver's per-peer rate gate and the inbound wire
   budget (`network.md`: "Per-peer rate limits", "Inbound wire budget"); pace a burst with `sendPacer`.
   An edit to a locked object is refused by the receiver, not only hidden by the sender.
9. **UI entry points:** the viewport menu, the object context menu, the shortcuts registry (one
   registry drives the bindings and the Settings list), the VR quick menu, and toasts. A decision the
   person must answer uses `showInfoToast` with a safe default on dismiss.
10. **The connected AI can do it too, in the same release.** Name the existing agent tool and its new
    action or field (a new tool name needs a ruling), with a test through the agent package, or write
    why not. Sign-in, account, settings that guard privacy, consent, publishing and payment are never
    AI-reachable. See `src/lib/guidance/ai-scene-tools.md` and `ai-app-tools.md`.
11. **Verify with two peers and a late joiner** (the `e2e-verify` skill): a suite in `tests/e2e/`,
    listed in `tests/e2e/battery.json`; a singleton the suite needs gets one row in
    `src/lib/debugHooks.js`. A wire shape change follows "Wire protocol version" in `network.md`.

## 4. Traps that cost a release

- **`broadcast()` swallows a send that throws.** No error does not mean it was sent: assert on the
  receiving page.
- **A per-object document can arrive before its object.** Park it and apply on arrival.
- **Connected means `$peers.openedPeers`,** not the length of the user list.
- **A module on one peer never moves another peer's camera.** Fly-to and follow calls are local.
- **`userData.play` is a public contract** that modules read; do not treat it as private to one module.
- **A menu during play is not a pause.** `isLocked` has three states; see "A play-mode substate".

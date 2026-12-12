---
name: peer-feature
description: Checklist for adding a feature, message type or module that must stay in sync between connected peers in theprototype.app. Covers the sync model choice, what must not replicate, the wire path, late joiners, cleanup, undo, UI entry points, the AI tool line and two-peer verification.
---

# Adding a replicated feature to theprototype.app

Everything a person does must be visible to the people connected to them. Every pattern named here
exists in the code: copy the implementation the step names. This file is the checklist; the rules
it rests on are not restated here.

| You need | Read |
|---|---|
| The replication rules (apply then send, late joiners, raw bytes, scene root, stamps) | `.claude/rules/replication.md` |
| Dispatch, handshake, rate limits, wire version, locks | `.claude/rules/network.md` |
| The shapes behind steps 4 to 9 (documents, presence, locks, undo, geometry) | `reference/checklist-detail.md` |
| Local, player-set, derived and play-substate state | `reference/state-kinds.md` |
| VR panels and the module side (world api, `userData.play`) | `reference/vr-and-modules.md`, `src/lib/sdk/CLAUDE.md`, `MODULES.md` |
| How to prove it with two pages | the `e2e-verify` skill |

## 1. Does it need a message at all?

Ask in order and stop at the first yes.

- **Is it extra settings on an object?** Put it on `userData.<feature>`: replication, sessions,
  autosave, prefabs and GLTF extras come for free (`userData.physics` is the reference; recipe in
  `reference/state-kinds.md`).
- **Is it derived, or true only for this viewer?** Keep it local: a writable and a local updater, no
  message type, pruned when a peer leaves (`networkQuality.js`). Layout, selection highlight, camera
  position and quality settings are local.
- **Can every peer work the view out from data that already replicates?** Replicate the data and
  decide the view locally. "Everyone's camera moves on Start" needs no camera message.
- **Is it state built from short pulses?** A peer that was not listening must be able to rebuild it:
  see "Derived from stamps" in `reference/state-kinds.md`.

## 2. Which sync model?

- **Deterministic.** Peers compute the same result from replicated inputs and the synced clock
  (`runtimeNow()`). Only inputs travel: node data, a seed, a press time. Seeded randomness only
  (`mulberry32`), no `Math.random()`, no accumulation in effects (compute from `base` and `time`).
- **Authoritative.** One peer simulates and sends results as plain messages; the others apply them
  (physics: the initiator steps the world). Use it when the simulation cannot be deterministic, and
  guard against two authorities. Pick one model per feature.

## 3. Checklist

1. **State** lives in a store or a module-level writable, keyed by uuid or id, as plain data.
2. **A local mutation function applies, then broadcasts** (`annotationsHandler.js` is the pattern).
3. **A receive case** in `peerHandler.svelte.js`. The applier never re-broadcasts. The capability
   gate (`canApply`) stays the first dispatch line; a type the connection or handshake cannot live
   without goes in `ALWAYS_ALLOWED` (`cloudHooks.js`).
4. **Late joiners.** A `get<thing>` request in `sendHandshake()` and a full-state reply that retries
   until the channel is open (`sendNodes`, `sendJoints`). A singleton pushes with a monotonic
   `changedAt` stamp under its own message type. Growing an existing record needs no new message.
5. **Where it lives in the scene.** Children of `objectsGroup` replicate; scene-root groups with a
   fixed `name` are local or derived and are rebuilt from state. Four paths carry per-object state
   without a shared serializer (peer object sync, autosave, sessions and `.tpscene`, undo): check
   your field on each.
6. **Cleanup** when a peer leaves, in `commandsHandler.handleDisconnected`. A per-peer map of your
   own is cleared in both teardown paths of `peerHandler`: `onConnClose` and `leaveSession`.
7. **Undo**, when it changes the scene: `registerHistoryKind(kind, apply)`. The applier replays the
   normal replicated action and learns the direction by identity (`state === entry.before`). The
   suite undoes and redoes.
8. **Limits.** A stream respects the receiver's per-peer rate gate and the inbound wire budget
   (`.claude/rules/network.md`); pace a burst with `sendPacer`. An edit to a locked object is
   refused by the receiver, not only hidden by the sender.
9. **UI entry points:** the viewport menu, the object context menu, the shortcuts registry (one
   registry drives the bindings and the Settings list), the VR quick menu, and toasts. A decision
   the person must answer uses `showInfoToast` with a safe default on dismiss.
10. **The connected AI can do it too, in the same release.** Name the existing agent tool and its
    new action or field (a new tool name needs a ruling), with a test through the agent package, or
    write why not. Sign-in, account, privacy settings, consent, publishing and payment are never
    AI-reachable. See `.claude/rules/ai-scene-tools.md` and `.claude/rules/ai-app-tools.md`.
11. **Verify with two peers and a late joiner** (the `e2e-verify` skill): a suite in `tests/e2e/`
    listed in `tests/e2e/battery.json`; a singleton the suite reads gets one row in
    `src/lib/debugHooks.js`. A wire shape change follows the wire protocol version rule in
    `.claude/rules/network.md`.

## 4. Traps

- **A send that throws is swallowed.** No error does not mean it was sent: assert on the receiving page.
- **A per-object document can arrive before its object.** Park it and apply on arrival.
- **Connected means `openedPeers`,** not the length of the user list.
- **A module on one peer never moves another peer's camera.** Fly-to and follow calls are local.
- **`userData.play` is a public contract** that modules read, not private to one module.
- **A menu during play is not a pause.** See "Play-mode substate" in `reference/state-kinds.md`.

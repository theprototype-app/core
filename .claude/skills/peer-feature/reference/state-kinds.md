# Kinds of state: what replicates, what stays local, what is derived

Reference for the `peer-feature` skill. Grep the bold rule or the symbol; do not read the whole file.

## Sync model references

- **Deterministic:** flow effects, script nodes, a seeded generator (`{op:'generate', seed}`), a
  button door (pressed plus a time), animated-import mixers. Only inputs travel.
- **Authoritative:** physics (the initiator steps the world and broadcasts `move` when bodies
  move), pong (the spawner owns the ball). The input-forwarding recipe for a module: every peer
  sends its inputs, only the `api.physics.isInitiator()` peer applies them, and the result
  replicates as plain moves.

## Local state

- **Derived or per-viewer state gets no message type and no send.** A local writable and a local
  updater, pruned in `handleDisconnected` (or derive the UI from live peers so a stale entry cannot
  render). If two peers would compute the same value, or it is a personal setting, keep it off the
  wire.
- **References:** `networkQuality.js` (per-peer stats polled locally), the Explorer pack library
  (only a placed object replicates), input claims (`claimInput` pauses this peer's own consumers),
  view mode and quality prefs, window layout, and the camera preview layer (the camera object is
  shared content; looking through it is yours, and only "X previews camera Y" travels, as presence).
- **An armed tool is neither replicated nor persisted and must not outlive its edit session.** Every
  in-session mode is reset in `exitEditMode` / `exitFaceEdit`. Sizes and look prefs are the
  opposite: local and persisted, because they are about eyesight and screen.
- **Two handlers that can claim the same key agree through the event (`defaultPrevented`).** A
  one-shot store flag is consumed by whichever runs first and the other acts anyway.

## Player-set values

A value the player sets at play time (a HUD slider) is neither authored (a document) nor derived.

- **Default it to local; sharing is an explicit per-element opt-in.** A volume slider is mine, a
  difficulty setting is the host's. Sharing everything makes my volume change everyone's, which
  looks like the feature working.
- **When shared, it is latest-wins per item, not per map.** Different people touch a shared menu at
  once, so each item carries its own monotonic stamp and refuses only a strictly older write.
- **It is play-time state.** A restore clears it and no snapshot holds it, or a loaded scene inherits
  the last game's settings.
- Worked example: `hudDocs.js` (`hudValues`, `setHudValue`, `sharedHudValues`) and `hudSync.js`
  (`hudvalue`, `hudvalues`, `gethudvalues`).

## Replicate the data, decide the view locally

- **A shared camera move needs no camera message.** The press and the game state replicate, so every
  peer reads the same state and starts its own camera preview. Nobody's viewpoint is forced from
  another machine.
- **This model needs a catch-up for the peer that saw no transition.** A late joiner arrives with
  the state already set (`syncGameCameraNow`).
- **Set the latch that stops the catch-up repeating on success, not on intent.**

## Derived from stamps

A trigger pulse is short; state derived from it must be rebuildable by a peer that was not listening.

- **Prefer a stamp comparison: it converges.** "Most recent set or reset wins" needs no history, and
  a joiner is exact the moment either fires.
- **A count does not converge.** The trigger log keeps one stamp per node, so a joiner starts empty
  and runs behind forever. Use a count only where the question is ordinal (a Counter, a toggle
  parity), and say so in a comment. Seed randomness from the replicated stamp, never from a count.
- **Withhold a derived moment until it passes.** A Delay that publishes `stamp + seconds` up front
  fires its consumers at once: they act on a stamp edge, not on a time.
- **Bridge pull and push consumers explicitly.** A pulling reader (`triggerStampFor`) sees a derived
  stamp; pushing state (a Counter's count) lives in the apply function and does not. Without
  `updateDerivedPulses` a delay into a counter is a silent no-op.
- **A fresh action node refuses a stale stamp.** A node created while an old pulse is live would
  adopt it and fire on creation: register each trigger-edge family in `actionSeenAt`. Do not refuse
  everything, or a new binding's first press is swallowed.

## Play-mode substate: a menu is not a pause

- **`isLocked` has three states and the menu loop never writes it.** A menu needs the pointer free
  while play continues: `playPointerFree` is a substate with one writer, and the camera follows the
  state through one effect.
- **Visibility is the state.** Key the substate off "a menu-marked screen is visible", so every path
  that hides it (a node, a state binding, undo) restores gameplay, and it is correct per peer. A
  flow node writing the substate would replicate a per-peer fact and strand pointers.
- **A pause is a game rule, not a UI mode.** Freezing a shared simulation locally desyncs, so
  `paused` replicates and freezes everyone, with the pause span banked in the replicated singleton
  so a late joiner's clock agrees. A game that wants a pausing menu wires menu-open to pause.

## The cheapest feature: settings on `userData`

`userData.physics`, `userData.particles`, `userData.terrain` and `userData.camera` use this recipe.

1. **Stamp deterministic defaults where the object is built** (`geometries.svelte.js`). Every peer
   runs the same `/create`, so the initial state needs no message. Keep the literal inline when the
   settings module would close an import cycle into history.
2. **One write path** (`setPhysicsFor`, `setCameraFor`): mutate `userData`, record a `props` entry,
   send `{type:'objectParameters', parameter:'<feature>', uuid, ...}`, then poke
   `objectsGroup.update(v => v)`. THREE trees are not reactive: the poke is what the UI sees.
3. **Add the `parameter` case to `commandsHandler.objectParameters` and the key to the `props`
   history applier** (`objectActions.js`). A missing case is invisible locally: prove it with a
   two-peer suite.
4. **Visuals built from that data live at the scene root, keyed by uuid,** rebuilt from `userData`
   and following the object per frame, never as a child of the object.

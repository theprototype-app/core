# Kinds of state: what replicates, what stays local, what is derived

Reference for the `peer-feature` skill: read the part you need (grep the bold rule or the symbol), not the whole file. Older notes say `window.__stores` and the App.svelte hook: read that as the test facade `window.__tp.test.v1` and one row in `src/lib/debugHooks.js`.

## First decision: which sync model?

- **Deterministic** — peers compute identical results from replicated inputs + the
  synced clock (`moduleSDK.runtimeNow()`; wall clock % day). Only inputs travel (node
  data, a seed, a press timestamp). References: flow effects, script nodes, dungeon
  (`{op:'generate', seed}` — determinism IS the netcode), button door (pressed+at),
  animated-import mixers. Seeded randomness only (`mulberry32`); no accumulation in
  effects (compute from `base` + `time`); no `Math.random()` in anything replicated.
- **Authoritative** — one peer simulates and broadcasts results as plain messages;
  others just apply. References: physics (initiator steps the world, movement-gated
  `move` broadcasts, busy-guard message), pong (spawner owns the ball at ~12 Hz), the
  car module (the blessed INPUT-FORWARDING recipe: every peer sends its inputs
  `{op:'drive', throttle, steer}` at ~20 Hz, only the `api.physics.isInitiator()`
  peer applies motors — result replicates as plain moves). Use when simulation can't
  be deterministic; guard against two authorities.

## Not everything replicates — some state is deliberately LOCAL

Resist the "every mutation broadcasts" instinct for state that is DERIVED or per-viewer:
do NOT add a message type or `$peers.send`, just a local writable + local updater, and
prune it in `handleDisconnected` (or derive the UI from live peers so stale entries
can't render). References: `networkQuality.js` (per-peer RTT/relay from `getStats()`,
polled locally), the Explorer **pack library** (imported packs stay local until an
explicit future "Share"; only a *placed* object replicates through the normal import
path), input claims (`inputRuntime.claimInput` — a claim only pauses THIS peer's own
input consumers, nothing on the wire), view mode/shadow quality/sculpt brush prefs,
the LOCAL-prefs modules (themes, cameraClip + orbit feel, gridSettings, WindowShell
`ws:*`, remembered menu sizes `ctx:searchHeight:<kind>`), and the whole camera
PREVIEW/PiP layer (#16: the camera OBJECT is shared scene content, but looking
through it, the picture-in-picture window and the frustum wireframes are yours
alone — only "X is previewing camera Y" goes on the wire, as presence). Rule of thumb:
if two peers would independently compute the same value, or it's a personal setting,
keep it off the wire.

**An ARMED TOOL is neither replicated nor persisted, and must not outlive its session.**
Knife, Slide, Proportional and the bevel params are in-session modes: a peer must not see
your armed tool, and finding it still armed after re-entering an edit session is a bug (every
one of them is reset in `exitEditMode`/`exitFaceEdit`). Sizes and look prefs are the opposite
— local AND persisted (`vertexHandleScale`, `vertexHandleAdaptive`, `meshGizmoEnabled`,
`faceGizmoSpace`, `proportionalRadius`) because they are about eyesight and screen, not scene.
And when two handlers can claim the same KEY (two Escape listeners, in faceEdit and the
toolbox), let them agree through the EVENT (`defaultPrevented`) — a one-shot store flag is
consumed by whichever runs first and the other acts anyway.

## A THIRD kind of state: PLAYER-SET values (21-D4)

Before this batch every piece of state was one of two things: AUTHORED (a document,
replicated, saved, undoable) or DERIVED (computed by every peer from replicated data,
never sent — golden rule 8). A HUD slider is neither. It is set by the PLAYER at play
time and nothing already on the wire lets a peer compute it.

The rule that came out of it: **default such a value to LOCAL, and make sharing an
explicit per-element opt-in.** A volume slider is mine; a difficulty setting is the
host's. Sharing everything means my own volume changes everyone else's — a failure
nobody files as a sync bug, because it looks like the feature working.

When it does travel, it is latest-wins **PER ITEM**, not whole-map, and that is the
difference from a document: a document has ONE author per gesture (so whole-doc +
gesture collapse is right), while player-set values are touched by DIFFERENT PEOPLE AT
ONCE — that is what a shared settings menu IS. So each item carries its own monotonic
stamp and refuses only a STRICTLY older write. And they are PLAY-TIME state: a restore
clears them, and no snapshot holds them, or a loaded scene inherits the last game's
settings.

`hudDocs.js`'s `hudValues`/`setHudValue`/`sharedHudValues` + `hudSync`'s
`hudvalue`/`hudvalues`/`gethudvalues` are the worked example.

## Replicate the DATA, decide the VIEW locally (21-D6)

"Press Start and everyone's camera moves to the play camera" needs NO camera message.
The press already replicates; the game STATE already replicates; so every peer reads
the same state and calls `startCameraPreview` **itself**. Nobody's viewpoint is ever
forced from another machine, which is the same house rule as "a peer's module must
never move your camera" and `nodetrigger`.

The one thing this model always needs is a CATCH-UP for the peer that saw no
transition: a late joiner arrives with the state already set, so there is no edge to
react to (`syncGameCameraNow`). And whatever latch stops that catch-up from repeating
must be set on SUCCESS, not on intent — see the CLAUDE.md gotcha.

## DERIVED-FROM-STAMPS state, and its two flavours (21-E4)

A trigger pulse is ~0.3s wide; persistent state derived from it must be rebuildable
by a peer that was not listening. Two mechanisms, and the difference decides
late-joiner behaviour:

* **A STAMP COMPARISON converges.** "Most recent set vs reset wins" needs no history:
  a joiner is exact the moment either fires. Prefer it wherever the question can be
  phrased as *which happened last*.
* **A COUNT does not.** The trigger log keeps one stamp per node, so a joiner starts
  empty and a count runs N behind FOREVER. Measured on `random.reroll`: a count seed
  left one peer rolling different numbers permanently ([651721, 651721, 186302]);
  the same node seeded from the replicated STAMP read 932539 on all three.
  Counts are legitimate only where the question is inherently ordinal (a Counter
  node, a toggle parity) — and then SAY so in a comment, because the drift is real.

Two more rules from the same batch:

* **Withhold a derived moment until it passes.** A Delay whose output stamp is
  published as `stamp + seconds` up front fires its consumers INSTANTLY: they act on
  a stamp EDGE, not on a time. Publish nothing until the moment arrives.
* **Event consumers split into PULL and PUSH halves.** Pulling readers (a value
  input, `triggerStampFor`) see a derived stamp for free; pushing state (a Counter's
  count, a latch's parity) lives inside the apply function and does NOT. Bridge them
  explicitly (`updateDerivedPulses`, `replicate: false`) or `delay -> counter` is a
  silent no-op — the worst outcome on offer.
* **A fresh action node must refuse a STALE stamp.** A node created while an old
  pulse is still live ADOPTS it and fires on creation (wire a minute-old On Click
  into a new Set Game State and the game starts as the edge connects). Register every
  trigger-edge family in the shared `actionSeenAt` map. The over-aggressive fix is
  equally wrong: refuse-everything swallows a just-built binding's first press.

## A play-mode SUBSTATE, and why menus are not pauses (21-E3)

`isLocked` is tri-state and its loss was WELDED to leaving play (one branch did both,
plus a camera swap). A menu needs the pointer free while play continues, so
`playPointerFree` is a SUBSTATE with ONE writer, `isLocked` is never written by the
menu loop (which keeps the exit debounce structurally unreachable), and the camera
follows the STATE through one effect — the lock event does not fire on the exit path
that matters. Two design rules that generalise:

* **Visibility IS the state.** Keying the substate off "is a menu-marked screen
  visible" means every path that hides it (a node, a state binding, undo) restores
  gameplay for free, and it is per-peer correct because both inputs are local. A flow
  NODE writing the substate would replicate a per-peer fact and strand pointers.
* **A pause is a GAME RULE, not a UI mode.** Freezing a shared simulation locally
  desyncs by construction, so `paused` replicates and freezes everyone (physics, the
  effect clock, the round clock — with the pause span banked IN the replicated
  singleton so a late joiner's clock agrees). Menus do not pause by themselves; a
  game that wants that wires menu-open to the pause action.

## The cheapest replicated feature: put it on `userData`

Before designing messages, ask whether the feature is really "extra settings on an
object". If so, store them on `userData.<feature>` and you inherit replication,
sessions, autosave, prefabs and GLTF extras for FREE — `userData.physics`,
`userData.particles`, `userData.terrain`, `userData.camera` (#16-P5 scene cameras)
and the `__localOnly`/`__uuid` markers all ride this. The recipe:

1. Creation stamps deterministic defaults in the same place the object is built
   (`geometries.svelte.js` — every peer runs the same `/create`, so no message is
   needed for the initial state). Keep that literal INLINE if the settings module
   would close an import cycle (cameraObjects reaches history; geometries sits in
   history's subtree — the camera defaults are duplicated on purpose, commented).
2. ONE write path — `setPhysicsFor(uuid, patch)` / `setCameraFor(uuid, patch)`:
   mutate userData, `recordEntry({kind:'props', before, after})`, send
   `{type:'objectParameters', parameter:'<feature>', uuid, <feature>}`, then poke
   `objectsGroup.update(v => v)` (THREE trees are not reactive — the poke is what
   the UI, the viz and any derived store actually see).
3. Add the `parameter` case to `commandsHandler.objectParameters` AND the key to the
   `'props'` history applier in objectActions, so remote writes and undo/redo both
   land. **Verify the applier with a two-peer suite**: a missing case is invisible
   locally (a #16 edit to that file silently never hit disk — the peer test caught
   it when the message provably arrived but nothing changed).
4. Anything VISUAL built from that data (frustum wireframes, collider proxies)
   belongs at the SCENE ROOT keyed by uuid, rebuilt from the userData and following
   the object per frame — never as a child of the object (rule 5 below).



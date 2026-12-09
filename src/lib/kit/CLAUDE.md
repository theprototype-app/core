# src/lib/kit: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## The kit document and its one authority
Files: `src/lib/kit/authority.js:49` (`pickAuthority`), `src/lib/kit/core.js:34` (`KIT_REQ`), `src/lib/kit/core.js:36` (`RID_WINDOW`), `src/lib/kit/core.js:38` (`RESEND_MS`), `src/lib/wireValidate.js:504` (`kit` row)
- The game kit is `src/lib/kit/`, exposed as `api.kit`, and proven by the logic sim.
- There is one replicated kit document `{rev, at, by, rids, slices: {piece: slice}}`, written only by the authority.
- `kit/authority.js` `pickAuthority` picks: the host, else the physics initiator, else the smallest open peer id. The app passes no host, so the authority is the peer Towers and football already pick.
- An action on any other peer is a `kitreq` that the authority applies once. Its request id is kept in a 64-entry `rids` window, the request is re-sent every 1.2 s until a document acknowledges it, and it is adopted by the next authority when the host leaves.
- The document is latest-wins on the session-clock `at`.
- A scene clear resets the kit on every peer, stamped fresh. Why: a stale handshake document must lose.
- Wire types are `kit` and `kitreq`: wireValidate rows, ROOM_SCOPED, pushed in the handshake and by pushWorldState.

## Kit events, node pulses and timers
Files: `src/lib/kit/core.js:193` (`emitLocal`), `src/lib/kit/entityApp.js:182` (`fireModuleTrigger`), `src/lib/kit/runtime.js:193` (`tickKit`)
- Events (`ev` on the `kit` message) fire every peer's listeners.
- The node pulse (`fireModuleTrigger kit-<piece>-<event>`) fires only where the event was witnessed.
- A spec call marked `local: true` stays on its peer (`emitLocal`, replicate:false).
- Timers (an intro, a limit, a respawn) are derived from document stamps and turned into ops by the authority's tick. Do not keep them as local timers.

## One spec per piece generates the api and the nodes
Files: `src/lib/kit/spec.js:126` (`kitApi`), `src/lib/kit/spec.js:212` (`kitNodeItems`), `src/lib/kit/nodes.js:51` (`node:<id>:<stamp>` request id), `src/lib/kit/core.js:452` (`runNodeAction`), `src/lib/flowRuntime.js:2362` (`updateGameNodes`)
- One spec per piece (`<piece>.spec.js`) generates both `api.kit.<piece>` and the node group. Do not hand-write either side.
- `kitApi`: events become `on<Name>`; `tracked` extras and `owned` calls journal their teardown (the lifecycle seam).
- `kitNodeItems`: node type `kit-<piece>-<name>`, AnimationNode cards, nodeCatalog groups named `Kit: ...`, docs from the spec `doc`.
- A kit action node acts on its stamp edge inside updateGameNodes with request id `node:<id>:<stamp>`. Why: a press seen by every peer is then one change.
- An unwired object input on a kit node means the graph's owner.

## The kit pieces
Files: `src/lib/kit/rules.js`, `src/lib/kit/runtime.js:261` (`kitCheckGrab`), `src/lib/playSettings.js:101` (`resolvePlaySettings`), `src/lib/kit/round.js`, `src/lib/kit/index.js:19` (`KIT_PIECES`)
- `rules`: reach, jump and bounds are laid over the scene play block by resolvePlaySettings, so every grab path and the VR teleport and jump obey them. `kitCheckGrab` is reach + game vetoes, asked before the grab by playInteract and the VR grip.
- `round`: states menu / intro / playing / paused / won / lost / results. It drives and adopts core's gameState, supports restart while playing, and backs the pause menu's Restart.
- `levels`: a code table, unlock and stars rules, per-device progress or a game's own `store`, session results, modes keep the level, and it feeds the level picker.
- `score`: once, per-player, device best per game/level, leaderboard.
- `pickups`: once, derived respawn, grants into score/round, touch by the player's own body at about 10 Hz.
- The entity pieces append spawner / health / mover rows.
- Towers is ported to the kit: its levels, round, score and reach/jump are on the kit, and its own save key is kept.
- `entityHub` counts a kit.round number change only once the kit document is real (rev > 0). Why: a lowest-id joiner read the session's round arriving as a new round and cleared the wave.

## The logic sim and kit suites
Files: `tests/unit/sim/logicSim.js`, `tests/e2e/kit-core.test.cjs`, `tests/e2e/towers-levels.test.cjs`, `tests/e2e/game-towers.test.cjs`
- The logic sim (`tests/unit/sim/logicSim.js`) runs N fake peers, a fake clock and an in-memory wire that passes every message through the real `validateWireMessage`. A refusal fails the sim.
- It has per-peer fake gameState and storage, and join / leave / partition. Rule proofs run in milliseconds.
- Suites: vitest `sim/*` (about 110 tests); e2e `kit-core` (two peers + a joiner, the real wire), `towers-levels` and `game-towers`.

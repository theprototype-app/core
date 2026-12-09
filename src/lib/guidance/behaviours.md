# behaviours: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Behaviours: one file in a flow node, run on the kit's authority
Files: `src/lib/behaviours/core.js:38` (`BHV`), `src/lib/behaviours/core.js:41` (`GRACE_MS`), `src/lib/behaviours/app.js:106` (`kitAuthorityId`), `src/lib/wireValidate.js:539` (`bhv` row), `src/lib/peerScenes.js:648` (ROOM_SCOPED `bhv`)
- Behaviours are code-first game logic with a derived live node view, in `src/lib/behaviours/`.
- A behaviour is `export default behaviour({params, state, on, ...methods})`, one file held in a `behaviour` flow node's `data.code`. Why: persistence, replication, late joiners, undo and the Explorer `.js` listing (sceneAssets) are then the node-data paths that already exist.
- The pure core is `define/events/core/source/analyze/graph.js` (the kit/core.js host-adapter shape); `app.js` is the app adapter.
- Handlers run on the kit's authority only (`kitAuthorityId`).
- Local events (grabRequest, which is the kit.rules veto, and spec `local` events) run where they happen, and a state write made there is put back.
- After every handler the authority diffs `this.state` (as JSON) and sends the whole document `bhv` `{id, rev, at, by, state, started, seq, timers, fired}`: a wireValidate row, ROOM_SCOPED, with dispatch and a handshake push, latest-wins on (at, rev, by).
- `this.after(s, 'method', ...args)` timers live in the document, so the next authority fires them. A closure timer is local.
- `rand()` is mulberry32 seeded per dispatch by (id, handler, doc.seq).
- The joiner trap: a peer that has not heard a document may not act as its authority until it hears one, is alone, or `GRACE_MS` (2 s) has passed since its last connection change. Why: under the smallest-id rule a joiner is the authority on connect, and its initial state would overwrite the game.

## Loading a behaviour: lint, compile, lifecycle
Files: `src/lib/behaviours/analyze.js:373` (`analyze`), `src/lib/behaviours/analyze.js:29` (`BANNED`), `src/lib/behaviours/source.js:116` (`compileBehaviour`), `src/lib/behaviours/source.js:132` (`dataUrlImporter`), `src/lib/behaviours/app.js:54` (`moduleIdOf`)
- Loading starts with `analyze` (acorn). The lint bans Math.random, Date, performance.now, storage, DOM, globalThis, network, eval, bare timers and import. A lint error stops the load on every peer.
- Then `behaviours/source.js compileBehaviour(source, importer)` runs with the caller's importer (`dataUrlImporter` in node and tests).
- `source.js` puts its one-line prologue on line 1 (`behaviour, kit, dist, clamp, lerp`; `kit` is a proxy bound to the behaviour's traced kit face when it starts) and adds the loop guard, whose counter is reset per dispatch by an appended epilogue line. Keep the prologue to one line so line numbers match the file.
- There is one lifecycle module per behaviour, `behaviour:<nodeId>`, with one kit face for its whole life. Its listeners are tracked; an early off releases its registry entry.
- Removal, Stop and scene clear run `disposeRegistrations` and ask `kit.impls.spawner.disown` directly. Why: kitApi journals an `owned` disown only on the peer that called spawn, and a promoted authority never had one.
- A source edit is not an unload: the definition is swapped, and state and entities are carried. Why: a knob turn must not wipe the wave.
- Behaviour modules stay out of `loadedModules`: no module-version toasts, no Modules manager rows.

## The behaviour view and knobs
Files: `src/components/editors/behaviours/BehaviourView.svelte:42` (`behaviourViewOpen`), `src/stores/flowStore.js:331` (`behaviourViewOpen`), `src/lib/behaviours/graph.js` (`deriveGraph`), `src/lib/behaviours/analyze.js:562` (`setParamLiteral`), `src/components/editors/NodeProperties.svelte:60` (`recordFlowNodesEntry`)
- The view is `BehaviourView.svelte`, an overlay over the Node editor inside Flow.svelte with its own SvelteFlowProvider. It opens from the card's Open view through `behaviourViewOpen` in flowStore.
- `deriveGraph` lays out columns: events and params, then handlers + methods, then state / kit calls (labelled as the generated `kit-<piece>-<call>` node) / timers / payload actions. Edges are reads (dashed), writes and calls.
- The graph is rebuilt only when the structure changes.
- The live layer runs at 10 Hz from `runtime.live(id)`.
- The glow is what this view saw change (a fired count arriving in the document), never another peer's stamp compared against the local clock.
- A knob previews with `runtime.setParam`. On release, `setParamLiteral` rewrites one literal and `recordFlowNodesEntry` with op 'data' records it: one undo entry.
- Suites: vitest `sim/behaviours` (14 tests, on logicSim via `behaviourSim.js` and its `onPeer/extra` hooks) and `behaviourAnalyze` (23 tests); e2e `behaviours` (two peers + a joiner; proof ports side by side with kit-node versions).

## The behaviour runtime loads with the scene that uses it
Files: `src/lib/behaviours/load.js:62` (`loadBehaviours`), `src/lib/behaviours/load.js:95` (`receiveBehaviourMessage`), `src/lib/behaviours/debugHook.js`, `src/lib/behaviours/joinArrival.js:23` (`JOIN_SYNC_WAIT_MS`), `src/lib/codeParse.js:31` (`parseCheck`)
- `app.js` (with the sandbox guest, the analyzer and acorn) is off both boots. Do not import it from boot code.
- `peerHandler` imports the leaf `behaviours/load.js`, which queues `bhv` messages in order until `app.js` is in.
- `loadBehaviours()` triggers: a `behaviour` node in any graph (flowRuntime's graph watch, so the chunk is fetched while the scene still loads), a `bhv` message, `assistant.runPrompt`, `createTpAgent`, a behaviour tool call, opening a behaviour view, and the `behaviours` debug hook.
- The debug hook (`behaviours/debugHook.js`) makes a test page start behaviours the way boot used to. So a debug page never shows the on-demand path.
- `joinArrival.js` owns the joiner's "host's first batch" watch from boot. Why: a late start cannot tell a closed batch from one not begun.
- `codeParse.js` holds the code workspace's parse check. Why: codeTabs is on the editor boot and has no acorn.
- NodeProperties, BehaviourView and CodeWorkspace read the analyzer and the module through `load.js` stores, never by import.
- Built-app suite `behaviours-on-demand`: On start fires exactly once and its state is there on the first timer tick, on a plain /play page. `BHV_DELAY_MS` holds the chunk as a slow network would.

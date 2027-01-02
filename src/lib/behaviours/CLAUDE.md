# Behaviours: rules

Rules for the behaviour runtime in this folder (code-first game logic held in a `behaviour` flow node) and its view in `src/components/editors/behaviours/`. The author's side is in `MODULES.md`.

## Document and authority
- **A behaviour is one file held in a `behaviour` flow node's `data.code`.** Persistence, replication, late joiners, undo and the Explorer listing are then the node-data paths that already exist: do not add a second store for the source.
- **Handlers run on the kit's authority only.** Local events (`grabRequest`, spec `local` events) run where they happen, and a state write made there is put back. (`app.js`, `../kit/runtime.js`: `kitAuthorityId`)
- **After every handler the authority sends the whole `bhv` document, latest-wins on (at, rev, by).** A new document field needs the `wireValidate` row, and the message stays room-scoped with a handshake push. (`core.js`: `BHV`, `../wireValidate.js`, `../peerScenes.js`: `ROOM_SCOPED`)
- **A peer that has not heard a document may not act as its authority until it hears one, is alone, or `GRACE_MS` has passed since its last connection change.** Under the smallest-id rule a joiner is the authority on connect, and its initial state would overwrite the game. (`core.js`: `GRACE_MS`)
- **Timers that must survive an authority change go through `this.after(s, 'method', ...args)`.** Those live in the document, so the next authority fires them; a closure timer is local and dies with its peer. (`core.js`)
- **Randomness is `this.rand()`, seeded per dispatch by (id, handler, `doc.seq`).** A replay of the same events gives the same numbers on every peer; the lint bans `Math.random`. (`core.js`: `mulberry32`)
- **Keep the pure core free of app imports.** `define`, `events`, `core`, `source`, `analyze` and `graph` run in node tests and the sim; `app.js` is the only app adapter. Guards: vitest `sim/behaviours`, `behaviourAnalyze`.

## Load, compile, lifecycle
- **A lint error from `analyze` stops the load on every peer.** The lint bans `Math.random`, `Date`, `performance.now`, storage, DOM, `globalThis`, network, `eval`, bare timers and `import`; loosening one entry is a desync on every peer. (`analyze.js`: `BANNED`)
- **Keep the compile prologue to one line.** `source.js` puts the scope prologue on line 1 and resets the loop guard in an appended epilogue line, so line numbers in errors match the file. (`source.js`: `compileBehaviour`)
- **There is one lifecycle module per behaviour, `behaviour:<nodeId>`, with one kit face for its whole life.** Its listeners are tracked in the SDK lifecycle registry, and an early off releases its entry. (`app.js`: `moduleIdOf`)
- **Removal, Stop and scene clear run `disposeRegistrations` and also ask the kit spawner to disown directly.** The kit journals an owned disown only on the peer that called spawn, and a promoted authority never had one. (`app.js`)
- **A source edit is not an unload.** The definition is swapped, and state and entities are carried: a knob turn must not wipe the wave. (`app.js`)
- **Behaviour modules stay out of `loadedModules`.** No module-version toasts and no Modules manager rows for them.

## On-demand loading
- **Never import `app.js` from boot code.** With the sandbox guest, the analyzer and acorn it is off both boots. `peerHandler` imports the leaf `load.js`, which queues `bhv` messages in order until `app.js` is in. Guard: built-app e2e `behaviours-on-demand`. (`load.js`: `receiveBehaviourMessage`)
- **A new entry point that needs behaviours calls `loadBehaviours()`.** The triggers today are a `behaviour` node in any graph (flowRuntime's graph watch, so the chunk is fetched while the scene still loads), a `bhv` message, the assistant and agent entry points, a behaviour tool call, opening a view and the debug hook. (`load.js`: `loadBehaviours`)
- **Editor components read the analyzer and the module through the `load.js` stores, never by import.** NodeProperties, BehaviourView and CodeWorkspace sit on the editor boot. The code workspace's parse check lives in `../codeParse.js` for the same reason. (`load.js`)
- **`joinArrival.js` watches the joiner's first sync batch from boot.** A late-started watch cannot tell a closed batch from one not begun. (`joinArrival.js`)
- **A page that uses the `behaviours` debug hook starts behaviours eagerly.** It never shows the on-demand path, so prove load order on a plain `/play` page of the built app. (`debugHook.js`)

## View and knobs
- **The glow shows what this view saw change (a fired count arriving in the document).** Never compare another peer's stamp against the local clock. (`BehaviourView.svelte`)
- **Rebuild the derived graph only when the structure changes; the live layer polls `runtime.live(id)`.** A rebuild per state change resets the layout under the user. (`graph.js`: `deriveGraph`)
- **A knob previews with `runtime.setParam` and commits once on release.** `setParamLiteral` rewrites one literal and `recordFlowNodesEntry` with op `'data'` records it: one undo entry, one replicated node write. Guard: e2e `behaviours`. (`analyze.js`: `setParamLiteral`, `../flowGraphs.js`: `recordFlowNodesEntry`)

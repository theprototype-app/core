---
paths:
  - "src/lib/flowRuntime.js"
  - "src/lib/flowTickIndex.js"
  - "src/lib/flowGraphs.js"
  - "src/lib/flowSockets.js"
  - "src/lib/flowLayout.js"
  - "src/lib/flowPrefs.js"
  - "src/lib/coalesce.js"
  - "src/lib/objectFlow.js"
  - "src/lib/customNodes.js"
  - "src/lib/moduleNodeIO.js"
  - "src/lib/nodesHandler.js"
  - "src/lib/nodeCatalog.js"
  - "src/lib/triggerWhy.js"
  - "src/lib/starterRecipes.js"
  - "src/components/editors/Nodes.svelte"
  - "src/components/editors/nodes/*.svelte"
---
# Flow: rules

Rules for the flow runtime tick, graph documents and their sync, typed sockets, and node cards. Logic-node stamp rules are in `src/lib/nodes/CLAUDE.md`; the store mirror is in `src/stores/CLAUDE.md`.

## Runtime and triggers
- **An effect, physics, sound or onclick node in an object graph with no Object Selector targets the graph's owner; explicit wiring wins.** An action node resolves its target before it touches the rising-edge map: one node can be in the pair list twice (a selector edge and the implicit owner), and a targetless pair that consumes the edge makes the real pair look like a repeat. (`flowRuntime.js`)
- **A frame pass takes its nodes from `idx()`, not a full walk; ask `data` per frame.** It changes in place. (`flowTickIndex.js`)
- **Embedded Object Flow outputs are harvested at tick end for the next tick.** The one-frame latency is by design; inputs inject same-tick. (`flowRuntime.js`: `graphInputs`, `graphOutputs`)
- **A new trigger-edge action family registers in `actionSeenAt`.** A fresh action node otherwise adopts a stale stamp and fires on creation (an old On Click wired into a fresh Set Game State starts the game on connect). Do not refuse everything either: that swallows a just-built HUD binding's first press (e2e `hud-actions`). (`flowRuntime.js`: `actionSeenAt`)
- **In suites, settle about 600 ms after the peer holds the graph before pulsing.** First-seen is recorded at tick time, so a stamp minted before the peer's next tick is refused as stale and consumed. (`flowRuntime.js`: `actionSeenAt`)
- **Derive state from stamp comparisons, not counts, where expressible.** A count cannot converge for a late joiner: a seed or parity read from a local count leaves a joiner N steps behind for good. (`nodes/families/input.js`: `random`)
- **"Not in a round" says how stamps read, never a licence to mutate.** The round cutoff returns Infinity in menu/over so latches read as un-collected; the push side (the re-arm) acts only on a finite cutoff, or a spent per-round Once re-arms on every menu click. (`flowRuntime.js`: `applyNodeTrigger`, `gameState.js`: `roundCutoff`)
- **Never source a Delay from a node whose consumption deletes its log entry.** A Delay has no state and re-derives its fire moment from its trigger's stamp on every read; a Once's rearm deletes that entry, so the Delay erases its own trigger. Source from the click, whose entry persists. (`flowRuntime.js`: `stampOfSource`)
- **`setvariable` `add` is a per-peer read-modify-write.** Peers with skewed flow ticks can bank one pickup twice; there is no authoritative writer or per-stamp dedupe. Suites assert the world (hidden, collected), not the score. (`flowRuntime.js`)
- **A new fire site calls `noteCheck`.** The "why did this not fire" card and debugger row read it; checks are local per device and nothing replicates. Guard: e2e `trigger-why-78`. (`triggerWhy.js`: `noteCheck`, `flowRuntime.js`: `standingWhy`)

## Graph documents and sync
- **A writer sets both `flowGraphs` and `flowNodes`.** They mirror both ways, and the stale one is pushed back over the new one (old nodes under new edges reads as "the trigger fires and nothing happens"). (`stores/flowStore.js`)
- **`flowNodes.set()` and `flowEdges.set()` do not broadcast.** Only the `nodesHandler` entry points send. Push with `sendNodes(peerId)` and wait for the peer to hold the graph; nodesync's periodic hash compare heals slowly and racily. (`nodesHandler.js`: `sendNodes`)
- **Every applier and sender takes the target `graphId`; absent means the scene graph.** (`nodesHandler.js`)
- **Edge ids are `e-<source>[.<sourceHandle>]-<target>[.<targetHandle>]`.** Any other shape is dropped at a reconcile once a peer joins: the nodes stay, the wiring is gone. (`Nodes.svelte`, `nodeGroups.js`)
- **`setNodeData` is too heavy to drive anything rate-sensitive.** Each call runs the mirror, autosave dirty marking and graph serialization. Drive a per-frame value (a `time` node) instead. (`nodesHandler.js`: `setNodeData`)
- **Every `nodes` sender that is not a `getnodes` reply says `re: 0`.** Without it new peers read the snapshot as an old peer's reply. A reply echoes the ask id and never reverts a data key written after the ask. Guards: unit `nodeSnapshotCrossing`, `nodeSnapshotReplyMark`. (`nodesHandler.js`: `takeAsk`, `mergeGraphSnapshot`, `replyNodes`)
- **The nodesync join hold is timed from the link, not from the first nodesync.** A peer with no graphs sends no snapshot and no nodesync, so a window started later holds a real change back. (`nodesHandler.js`: `noteNodeSyncHandshake`)
- **`serializeGraphs` prunes orphan graphs at serialization only.** Undoing an object delete must find its flow intact. (`flowGraphs.js`)
- **The `flownodes` history kind stores serialized copies.** Replayed re-broadcasts must hash identically for nodesync. (`flowGraphs.js`)
- **Edge pruning on an interface or def change runs on the applier side, deterministically across every graph.** Each peer prunes the same edges without a message. (`objectFlow.js`: `pruneObjectFlowEdges`, `customNodes.js`: `pruneCustomNodeEdges`)

## Sockets
- **`moduleNodeIO.js` imports nothing.** flowSockets, flowRuntime and moduleSDK all read it, and an edge from it to any of them closes a cycle back into history. (`moduleNodeIO.js`)
- **`outputType` must not answer `'effect'` for a module value type, and an undeclared named module input must not type as `'number'`.** An effect output may only reach an effect input, and object to number is not a coercion, so either fallback makes a module node unwirable. (`flowSockets.js`: `outputType`)
- **The Object Selector card must render its `object` source handle.** Without it no object input is reachable and each node silently falls back to the implicit owner. Node to selector is "apply this to that" (the effect channel); selector to an `object` input is "which object" as data, the only way to give a node two operands. (`flowSockets.js`: `OUTPUT`)

## Catalog, cards and editor
- **A new node type goes in `nodeCatalog` and in `CORE_NODE_TYPES`.** The silent fallback is `UnknownNode`, which tells the user to install a module. Guard: e2e `flow-unknown-node`. (`Nodes.svelte`)
- **A new palette group needs an `ACCENTS` entry.** Without it cards render in the module-node gray and read as third-party. (`nodes/NodeWrapper.svelte`)
- **Input holds no `event` outputs and Triggers holds only sources (no declared inputs).** `gamepadaxis` is the one exception; domain groups hold both kinds. A group is palette-only: a move changes no wire or saved graph. Guard: e2e `palette-groups`. (`nodeCatalog.js`)
- **Wrap card content in one `flex w-full flex-col`, and put each named socket on its own labelled row.** NodeWrapper's slot is a flex row. A handle sits in a per-row relative wrapper (`-mx-3 px-3`, `top: 50%`); computed offsets drift from the rows they name. (`nodes/ObjectFlowNode.svelte` is the reference)
- **`flowLayout.js` and `coalesce.js` stay import-free leaves, and `freeRegion` is the one placement rule for anything that authors nodes for the user.** (`flowLayout.js`: `freeRegion`, `hudActions.js`)
- **The `classic` mouse binding stays the default and unchanged; the pref is local and never replicated.** (`flowPrefs.js`)
- **A starter recipe builds only from existing nodes, into the owner's own flow, in one history batch, with every write on a replicated path.** Guard: e2e `starter-recipes-78`. (`starterRecipes.js`: `insertStarterRecipe`)

# flow: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Flow runtime tick
Files: `src/lib/flowRuntime.js:3539` (`graphInputs`), `:3541` (`graphOutputs`), `:3046` (`__handles`), `:3371` (`parkAnimatedAtBase`)
- `flowRuntime` runs a per-frame tick over all graph documents.
- An effect / physics / sound / onclick node inside an object graph with no Object Selector implicitly targets the graph's owner. Explicit wiring wins.
- `graphInputs` / `graphOutputs` plumb embedded Object Flow nodes: scene values inject same-tick, outputs harvest at tick end for the next tick. The 1-frame latency is by design.
- Multi-output values travel as a `__handles` map unwrapped by `sourceHandle`.
- `keypress` nodes pulse via replicated triggers. Held keys re-stamp about 3 times a second.
- It also owns baseState rebase, suspend / resume for gizmo drags, `parkAnimatedAtBase` for serializers, module effects, and script + sound nodes.
- `soundRuntime`: sound-node panner chains, loop phase = synced clock. `scriptRuntime` runs script nodes.

## Object flow lifecycle and embeds
Files: `src/lib/flowGraphs.js:358` (`serializeGraphs`), `:269` (`'flownodes'`), `src/lib/objectFlow.js:22` (`interfaceOf`), `:55` (`pruneObjectFlowEdges`), `:85` (`removeEmbedsOf`), `:104` (`addObjectFlowToScene`)
- Object-flow create / delete replicate as `graphcreate` / `graphdelete`. The `'flowgraph'` history kind restores a deleted document wholesale.
- `serializeGraphs` prunes orphans at serialization only. Why: undoing an object delete must find its flow intact.
- The `'flownodes'` history kind records node / edge create / data / delete inside one graph as one undo entry. It stores serialized copies. Why: replayed re-broadcasts hash identically for nodesync.
- `interfaceOf` derives an embed's sockets from its Flow Input / Output nodes. `pruneObjectFlowEdges` is the applier-side invariant on interface changes. `removeEmbedsOf` runs on flow deletion. `addObjectFlowToScene` serves the context menu.

## Node sync across graphs
Files: `src/lib/nodesHandler.js`, `src/lib/nodeCatalog.js`, `src/lib/customNodes.js:44` (`pruneCustomNodeEdges`)
- Every applier / sender in `nodesHandler` takes the target `graphId`. Absent = scene (legacy compat).
- The full-state `nodes` message carries a `graphs` map. Hash / nodesync cover all graphs.
- `customNodes` are replicated user node defs. Def range-params get input sockets. `pruneCustomNodeEdges` prunes across every graph deterministically.

## Typed sockets
Files: `src/lib/flowSockets.js:65` (`outputType`), `:201` (`resolvedInputType`), `:230` (`replaceableInputEdges`), `:123` (`typeColor`), `src/components/editors/nodes/Socket.svelte`, `NODES.md`
- `flowSockets` holds typed socket coercion and colors. `Socket.svelte` wraps the xyflow Handle and paints `typeColor` by socket type, with `forceType` for data-declared types.
- `resolvedInputType` folds in the embed cases: flow outputs are gray `'any'`, embed inputs take the referenced flow's declared vtype.
- `replaceableInputEdges` = single-connection value inputs: a new wire replaces the old. Effect / event inputs keep multi fan-in.
- An effect output may only reach an effect input, and object -> number is not a coercion (a `'number'` input refuses an Object Selector). Module value types: see src/lib/guidance/modules-sdk.md, "Module node IO".
- The socket audit and verdicts live in the committed `NODES.md`.

## Node editor mouse bindings pref
Files: `src/lib/flowPrefs.js:20` (`FlowMouseBindings`)
- `src/lib/flowPrefs.js` holds the node editor's mouse bindings as a local pref leaf (svelte/store + safeStorage only). It is never replicated.
- `classic`: a left-drag pans. It is the default and must stay byte-identical to the behaviour before the pref existed.
- `select`: a left-drag rectangle-selects and a right-drag pans.

## Node placement rule and coalesced SDK change seams
Files: `src/lib/flowLayout.js:47` (`freeRegion`), `src/lib/coalesce.js:48` (`coalescedSubscribe`), `src/lib/coalesce.js:21` (`FRAME_FALLBACK_MS`), `src/lib/hudActions.js:40` (`freeRegion` import), `src/lib/sdk/flow.js:149` (`onChange`)
- `src/lib/flowLayout.js` + `src/lib/coalesce.js` are both leaves and covered by vitest. Keep them import-free of app modules.
- `freeRegion({w,h,graphId})` is the one placement rule for anything that authors nodes on the user's behalf. `hudActions.addBinding` calls it with side 'right', and its output there is byte-identical to before.
- The SDK `onChange` seams (`api.flow`, `game`, `peerVars`) each return `off()` and are journalled.
- Those seams coalesce to one call per frame, with a 100 ms timer fallback. Why: arriving peer edits are one task each.
- `flow.onChange` also fires on the trigger log. Why: a collected-state list changes on a fire.

## Why did this trigger not fire
Files: `src/lib/triggerWhy.js:44` (`noteCheck`), `src/lib/triggerWhy.js:95` (`whyCardLine`), `src/lib/flowRuntime.js:4506` (`standingWhy`), `src/lib/flowRuntime.js:4550` (`triggerWhyOf`), `src/lib/nodeLiveState.js:113` (`WHY_TRIGGERS`)
- `triggerWhy.js` is a leaf: the check map and the words.
- `noteCheck(nodeId, {who, fired, reason})` is called at the fire sites in flowRuntime: `fireObjectClick`, `fireObjectHover`, `fireSensorEdge` and the Collect refusals. A new fire site must call it too.
- `standingWhy(node)` in flowRuntime answers "why can it not fire right now": Edit mode, no sim, not the physics peer, no object, no sensor, disabled, muted, touch off, nothing wired.
- Checks are local per device: a check is what this device saw, and nothing replicates.
- `whyCardLine` (at most 40 chars; a fresh check wins for 10 s, then the standing reason) feeds the node card through nodeLiveState's `WHY_TRIGGERS` readers.
- `whySentence` feeds the Flow debugger's `#debug-why` row, live in Play only.
- Test seam: `flowRuntime.triggerWhyOf(id)` returns `{type, check, standing (a reason KEY), card, sentence}`.
- Suites: unit `triggerWhy78`; e2e `trigger-why-78`.

## Starter recipes
Files: `src/lib/starterRecipes.js:32` (`STARTER_RECIPES`), `src/lib/starterRecipes.js:150` (`insertStarterRecipe`), `src/lib/hoverInput.js:23` (`setHover`), `src/components/editors/Nodes.svelte:111` (recipes import)
- `starterRecipes.js` holds the `STARTER_RECIPES` data and `insertStarterRecipe(id, ownerUuid)`.
- A recipe builds only from existing nodes, into the owner's own flow, in one history batch ('Add recipe').
- Every write of a recipe goes on the replicated paths: spawnAtPoint, setPhysicsFor, setMaterialParam, createPath, nodecreate/edgecreate.
- The walk-up door recipe is the "On Near" pattern: a static sensor zone plus On Enter/Exit with who:player.
- Nodes.svelte puts them under "Recipes" in the pane menu, greyed on the scene graph.
- hoverInput's sampler writes `hoverState` with source `pointer`, so an unwired Highlight lights under the mouse in Interact and on a phone tap.
- Suite: e2e `starter-recipes-78`.

## No emoji in source
Files: `scripts/check-emoji.cjs:36` (`emoji-ok-file`), `src/lib/changelog.js:17` (`stripEmoji`), `src/components/shared/WindowShell.svelte:22` (mode icon)
- `scripts/check-emoji.cjs` (`npm run check:emoji`, run in CI) fails on a colour emoji in src. Comments are skipped.
- Exemptions: `emoji-ok` on the line, or `emoji-ok-file` for a file of user content such as chatTokens.js.
- WindowShell mode tabs take a Lucide name: lowercase-dash is an icon, anything else is a text glyph.
- `changelog.js stripEmoji` keeps the emoji-led older CHANGELOG entries out of What's new.
- Suite: unit `checkEmoji`.

## The palette rule for Input and Triggers
Files: `src/lib/nodeCatalog.js`, `tests/e2e/palette-groups.test.cjs`
- Input holds no `event` outputs; Triggers holds only sources (no declared inputs). So `gamepadbutton` (an `event`) is not Input and `counter` (a `number` with pulse/reset inputs) is not Triggers.
- Exception: `gamepadaxis` outputs a number but stays with its button.
- Only these two generic buckets are ruled; domain groups (Physics, HUD, Game, Animation) hold both kinds.
- `palette-groups` asserts it from the declarations. A group is palette-only: a move changes no wire, saved graph or message.

## A new node type has two registries and one is silent
Files: `src/lib/nodeCatalog.js`, `src/components/editors/Nodes.svelte:266` (`CORE_NODE_TYPES`)
- Add the type to `nodeCatalog` (palette) and `CORE_NODE_TYPES` in `Nodes.svelte` (card). Why: the fallback is `UnknownNode`, which tells the user to install a module. `flow-unknown-node` asserts the whole catalog resolves to a card.

## Write both `flowGraphs` and `flowNodes`
Files: `src/stores/flowStore.js:22` (`flowGraphs`), `src/stores/flowStore.js:30` (`flowNodes`)
- `flowGraphs` is the document the runtime reads (`allNodes` / `allEdges`). `flowNodes` is the active graph's editor view. They mirror both ways, so a writer sets both. Why: the stale one is pushed back over the new one, e.g. old nodes restored under new edges, which reads as "the trigger fires and nothing happens".

## An edge id must have the canonical shape
Files: `src/components/editors/Nodes.svelte:1014`
- Edge ids are `e-<source>[.<sourceHandle>]-<target>[.<targetHandle>]`, as Nodes.svelte builds them. Why: any other shape is dropped at a reconcile once a peer joins. The nodes stay, the wiring is gone.

## An action node resolves its target before it touches the rising-edge map
Files: `src/lib/flowRuntime.js`
- Why: one node can be in the pair list twice (an Object Selector edge and an implicit owner). A pair with no target that consumes the edge makes the real pair look like a repeat.

## The Object Selector has an output handle, and both wiring styles are needed
Files: `src/lib/flowSockets.js:36` (`OUTPUT`), `src/lib/nodes/families/scene.js:12` (`objectselector`)
- flowSockets declares `OUTPUT.objectselector = 'object'` and the card must render that source handle. Why: without it no object input (velocity.target, distance.a/b, proximity.a/b, lookat.target, collider.source) is reachable, and each node silently falls back to the implicit owner.
- node -> Object Selector is "apply this to that": the effect channel, one target. Object Selector -> an `object` input is "which object" as data: many consumers, and the only way to give a node two object operands (Joint's a/b, Distance's a/b).

## A named socket needs a labelled row, not a computed offset
Files: `src/components/editors/nodes/AnimationNode.svelte:117`, `src/components/editors/nodes/ObjectFlowNode.svelte`
- AnimationNode renders `spec.inputs` the ObjectFlowNode way: a relative wrapper whose `-mx-3 px-3` cancels the card padding, handle at `top: 50%`. Why: two stacks of absolutely positioned handles stop agreeing with the rows they name.
- The optional `inputLabels` map gives the text. Why: a socket id is the wire's name, not always a readable one.

## A trigger-edge action refuses a stamp older than the node
Files: `src/lib/flowRuntime.js:206` (`actionSeenAt`)
- A new trigger-edge action family registers in the shared map `actionSeenAt` in flowRuntime. Why: a fresh action node otherwise adopts a stale stamp and fires on creation (an old On Click wired into a fresh Set Game State starts the game on connect).
- Do not refuse everything. Why: that swallows a just-built HUD binding's first press (`hud-actions` goes red).

## Derive state from stamps, not counts
Files: `src/lib/nodes/families/input.js:83` (`random`)
- For state derived from triggers prefer stamp comparisons (latch set/reset) over counters (latch toggle parity) where expressible. Why: a count cannot converge for a late joiner. random's reroll seed read a local count and a joiner ran N rolls behind for good; seeded from the replicated stamp, peers converge on the next reroll. The suite pins which property each node has.

## A cutoff read on both the read and the mutate side needs two rules
Files: `src/lib/flowRuntime.js:4016` (`applyNodeTrigger`), `src/lib/gameState.js:226` (`roundCutoff`)
- The round cutoff returns Infinity in menu/over so latches read as un-collected. The push side (`applyNodeTrigger`'s re-arm) acts only on a finite cutoff, a real new round. Why: honouring Infinity there re-armed a spent perRound Once on every menu click and banked the variable without bound. "Not in a round" says how stamps read, never a licence to mutate.

## Never source a Delay from a node whose consumption deletes the log entry
Files: `src/lib/flowRuntime.js:2862` (`stampOfSource`)
- A Delay has no state: `stampOfSource` re-derives its fire moment from its trigger's stamp on every read. A Once's `rearm` deletes the Once's entry, so Delay-from-Once erases its own trigger as it fires.
- Source from the click, whose entry persists. A re-click during the wait then restarts the timer instead of stacking.

## A stamp minted before a peer's next tick is refused as stale
Files: `src/lib/flowRuntime.js:206` (`actionSeenAt`)
- `actionSeenAt` records first-seen at tick time, so a suite that pulses the moment the peer holds the graph loses by a few ms, and the guard then consumes the stamp. Settle about 600ms after the hold premise before pulsing. The guard is right for humans, who press seconds after wiring.
- A double-fire on level travel is self-limiting: the load replaces the graph holding the firing node.

## `setvariable` `add` is a per-peer read-modify-write
Files: `src/lib/flowRuntime.js`
- Every peer computes `current + 1` off its own tick, so peers with skewed flow ticks can bank one pickup twice. There is no authoritative writer or per-stamp dedupe. Suites assert the world (hidden/collected), not the score.

## A new palette group needs an `ACCENTS` entry
Files: `src/components/editors/nodes/NodeWrapper.svelte:14` (`ACCENTS`), `src/lib/nodeCatalog.js`
- `NodeWrapper`'s `ACCENTS` map is keyed by group name, so adding a group to `nodeCatalog` is two edits. Why: without it cards render in the module-node gray and read as third-party (`'Object Flow'` was missing: `flowinput` / `flowoutput` / `objectflow`).

## `flowNodes.set()` and `flowEdges.set()` do not broadcast
Files: `src/lib/nodesHandler.js:455` (`sendNodes`), `src/stores/flowStore.js:30`
- Only the `nodesHandler` entry points send; the store mirror writes `flowGraphs` locally. Push with `sendNodes(peerId)` and wait for the peer to hold the graph. Why: the peer otherwise catches up only through nodesync's periodic hash compare, which fails slowly and racily.

## The nodesync join hold is timed from the link
Files: `src/lib/nodesHandler.js:357` (`noteNodeSyncHandshake`), `src/lib/nodesHandler.js:342` (`NODESYNC_HANDSHAKE_MS`)
- `noteNodeSyncHandshake` runs in `sendHandshake` and again at the `getnodes` ask; a nodesync that beats both still starts the window. Why: a peer with no graphs sends no snapshot and no nodesync (count 0 is never broadcast), and the host never asks a joiner for graphs. Timed from the first nodesync, maybe minutes later, `NODESYNC_HANDSHAKE_MS` held a real change back about 26 s.

## A `getnodes` reply never reverts a data key written after the ask
Files: `src/lib/nodesHandler.js:160` (`noteNodesAsked`), `src/lib/nodesHandler.js:217` (`mergeGraphSnapshot`), `src/lib/nodesHandler.js:179` (`takeAsk`), `src/lib/nodesHandler.js:148` (`NODES_ASK_MS`), `tests/unit/nodeSnapshotCrossing.test.js`, `tests/unit/nodeSnapshotReplyMark.test.js`
- The reply is the peer's graph as of the ask, so it cannot hold a later write. `nodesHandler` remembers when it sent each peer `getnodes` (`noteNodesAsked`) and, per graph/node/key, when `setNodeData` last wrote. `mergeGraphSnapshot` drops those keys from an asked snapshot; unasked ones and earlier writes merge as before. Local only. Vitest `nodeSnapshotCrossing`.
- The reply is marked on the wire: `getnodes` carries `ask` (an id from `noteNodesAsked`), the answering snapshot echoes `re: <id>` (`replyNodes`, two reply sites in `sessions.js`).
- Every other `nodes` sender says `re: 0` (scene load, flow copy / undo, `flowGive`, the `sendNodes` heal). A new sender must too, or new peers read it as an old peer's reply.
- `takeAsk` matches a marked snapshot to its ask however late (a share question can wait minutes) and never takes `re: 0` for a reply. A peer too old to send `re`: its next plain snapshot is the reply, only within `NODES_ASK_MS` (30 s) of the ask. Vitest `nodeSnapshotReplyMark`, e2e `nodes-reply-mark-compat` (a v1.93.0 peer).

## `setNodeData` is too heavy to drive anything rate-sensitive
Files: `src/lib/nodesHandler.js:436` (`setNodeData`)
- It is not throttled, but each call runs mirror -> flowGraphs -> autosave markDirty -> serializeGraphs: about 5 of 50 calls at 40ms intervals land in 2s. Drive a per-frame value (a `time` node) instead.

## Node cards: one column wrapper, handles on per-row wrappers
Files: `src/components/editors/nodes/NodeWrapper.svelte`, `src/components/editors/nodes/ObjectFlowNode.svelte`
- NodeWrapper's slot is a flex row: wrap card content in one `flex w-full flex-col`, or fields squeeze side by side into the card (about 150px).
- Its content div is `relative p-3`, so absolute Handles anchor to the padded box. Per-socket handles use per-row relative wrappers with `-mx-3 px-3` + `style="top:50%"` to sit on the card edge, centred on their label (ObjectFlowNode is the reference).

## The node pane's empty bottom-right corner is the minimap
Files: none (general rule)
- A drag there pans at the minimap's scale (631px for an 80px gesture).

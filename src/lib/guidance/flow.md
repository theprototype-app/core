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

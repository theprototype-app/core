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

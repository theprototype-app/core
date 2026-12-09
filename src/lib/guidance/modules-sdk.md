# modules-sdk: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Module SDK and installs
Files: `src/lib/moduleSDK.js`, `src/lib/userModules.js`
- `moduleSDK` is the module API. `userModules` handles zip / URL installs.

## Module node IO
Files: `src/lib/moduleNodeIO.js:21` (`moduleValueNodes`), `:24` (`moduleValueTypes`), `:29` (`moduleNodeInputs`), `src/lib/flowSockets.js:65` (`outputType`)
- `moduleNodeIO` imports nothing. Why: flowSockets, flowRuntime and moduleSDK all read it, and an edge from it to any of them closes a cycle back into `history`.
- It holds `moduleValueNodes` / `moduleValueTypes` / `moduleNodeInputs`, which let a module node output a value, fire a trigger and learn its own id (module state -> core HUD). Without it module nodes are effect sinks only.
- `flowSockets.outputType` must not answer `'effect'` for an unknown (module) type. Why: an effect output may only reach an effect input, so a module value could be wired to nothing.
- An undeclared named input must not type as `'number'`. Why: that refuses an Object Selector (object -> number is not a coercion).
- The evaluator contract is the script-node one: a pure function of (data, time). Why: values are never sent, every peer derives them.

## Module toolboxes and cloudMount
Files: `src/lib/moduleToolboxes.js:44` (`openToolboxes`), `:123` (`buildToolboxItems`), `src/lib/cloudMount.js:17` (`cloudMount`), `src/lib/sdk/ui.js:63` (`registerToolbox`), `:20` (`registerMenu`)
- `moduleToolboxes` and `cloudMount` are store-only leaves. `api.registerToolbox` puts a module toolbox on the shared `ToolboxWindow`.
- `cloudMount` is the `(el) => cleanup` action extracted from CloudSlot.svelte, core's shape for hosting UI it does not own. A module writes plain DOM and inherits dragWindow persistence, focusStack, the <=640px bottom sheet and the whole `.tbx-*` contract.
- `openToolboxes` holds open / closed state for sessionless toolboxes. MeshEditPopup / SculptToolbar are rendered by a consumer's own `{#if}` over state their session stores own, and are deliberately not moved onto it.
- `buildToolboxItems(list, open, surface)` is the one builder the sidebar's Modules section and the viewport menu share (the `buildObjectMenuItems` precedent). Keep the filter there, not in Sidebar's markup.
- `sidebar: false` keeps a toolbox's viewport-menu row and drops the permanent burger-menu one (for a toolbox that belongs to a workflow, such as the collectible manager). Why: the burger menu is the app's own chrome and a row there is a standing claim on it. Absent = listed, so existing modules are unchanged.
- A toolbox is local, and hidden in Play mode unless it passes `playMode: true`.
- `api.openToolbox` / `closeToolbox` / `toggleToolbox` take the id `registerToolbox` returns.
- `openToolbox` also dismisses the Modules manager, the one chrome that can cover a toolbox. Pair it with `registerMenu`, which renders a button on the module's own card.

## Where the docs live
Files: `MODULES.md:1` (`# Writing modules`), `.gitignore:43` (`/docs/`)
- SDK authoring docs live on the public docs site (theprototype-docs: module-sdk.md and module-package.md). `MODULES.md` is committed in this repo.
- All planning docs live in the private cloud repo (`theprototype-app/cloud`, folder `plans/core/`, checked out locally at `../cloud` beside this checkout). Do not commit planning docs here.
- This repo's `/docs` is gitignored scratch space, with pointer READMEs inside.

## Script API: a member this build lacks is one typed error
Files: `src/lib/sandbox/scripts.js:602` (`missing`), `src/lib/scriptRuntime.js:108` (`API_NEWER`), `tests/unit/scriptApiNewer.test.js:1`
- The guest api's `missing(k)` throws `ScriptApiMissing`.
- `scriptRuntime` turns that into `API_NEWER` ("needs a newer version of the app"), not "not a function".
- `'name' in api` stays false, so a script can test `api.version` (now 3) or membership.
- Suite: vitest `scriptApiNewer`.

## An installed user module never updates itself
Files: `src/lib/moduleRequirements.js:110` (`classifyRequirements`), `tests/e2e/module-update-on-load.test.cjs`
- A scene asking for a newer module version than installed gets an Update offer in the load prompt (`classifyRequirements().outdated`, suite module-update-on-load).
- When a device report contradicts the tests, ask which module version the device ran before bisecting. Why: a device kept an old module across app versions and its old bug read as a new regression.

## A module counting on a stamp edge needs a first-sight rule
Files: `src/lib/flowRuntime.js:206` (`actionSeenAt`)
- Record when the node was first seen and treat older stamps as history (`actionSeenAt`'s rule, module-side). Why: a joiner seeds while the trigger log is empty; history lands later and the sweep banks a point per already-collected object.

## Do not document an API that does not exist
Files: `src/lib/sdk/ui.js:63` (`registerToolbox`)
- Before a JSDoc promise about a returned handle, grep for its consumer. Why: `registerToolbox` returned an id "to open/close it with" that nothing could open; `api.hud.rows` and moduleSDK's sidebar Modules section were promised the same way.

## A module's node-data write is one undo entry
Files: `src/lib/sdk/flow.js:202` (`setNodesData`)
- `api.flow.setNodeData` records one `flownodes` op:'data' entry (moduleId-attributed, before-values structuredClone'd); `setNodesData` one across graphs. Why: 60 `nodedata` messages (7.1 ms) left zero undo entries and Ctrl+Z undid the nodes' creation.
- The wire stays per-node `nodedata`. Data undo replays in reverse (a batch may write a node twice). A key absent before undoes to `{key: undefined}`: nodedata cannot delete keys.

## A module effect node pins its target's pose; two clocks
Files: `src/lib/gameState.js:226` (`roundCutoff`)
- The runtime re-seats an effect target's base every frame. An object that must move (a walking enemy) is named through a `target` object input on a value node.
- `api.game.roundCutoff()`/`startedAt` are session ms; `api.now()` and trigger stamps are seconds of day. `nodeValue` republishes at about 6 Hz.

## A spawned copy is a transient clone with no flow nodes
Files: `src/lib/sdk/flow.js:1`, `src/lib/flowRuntime.js:567`
- Its uuid is minted by the initiator, it lives only while the sim runs, and a `nodetrigger` carries only `{id, t}`: per-copy state (health) cannot ride the trigger log. Enemies with state are pre-placed.
- A module can author and pulse core's `spawn` node via `api.flow.addNodes` + `fireNodeTrigger`.

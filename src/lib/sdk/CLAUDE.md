# Module SDK: rules

Rules for changing the module api in core (`src/lib/sdk/`, `src/lib/moduleSDK.js` and the leaves they write). What each member is and how a module uses it lives in `MODULES.md`, not here.

## Docs and structure
- **Document a new or changed api member in `MODULES.md` in the same change, and nowhere else by hand.** `static/llms-full.txt` is generated from it by `npm run sync-llms`, and the docs site mirrors it. (`MODULES.md`, `scripts/sync-llms.cjs`)
- **Before a JSDoc promises a returned handle or a place a registration shows up, grep for its consumer.** A returned id that nothing can open, or a row no surface renders, is a documented api that does not exist. (`ui.js`: `registerToolbox`)
- **A new namespace is a new slice file plus one `SDK_TABLE` row, never another block in a shared file.** Slices are merged by property descriptor, so a getter member stays live: do not spread a slice into the api object. (`index.js`: `SDK_TABLE`)
- **Export every new public name from `moduleSDK.js` too.** It keeps the lifecycle and the peer plumbing and re-exports the rest, so importers never change path. (`../moduleSDK.js`)
- **Reach app modules (physics, addObjects, joints, objectActions, flowRuntime, audio and the like) only through the primed refs in `refs.js`.** A static import from a slice closes an import cycle back into history. (`refs.js`)
- **State that both the SDK and a history-reaching consumer need sits in a store-only leaf: the SDK writes it, the consumer reads it.** `moduleSDK` may not import `hudActions` or the toolbox hosts. (`../moduleHudKinds.js`, `../moduleToolboxes.js`)

## Lifecycle registry
- **Every member that leaves something behind journals its undo in the same edit.** Use `ctx.onDispose(undo, kind, {key})` (a `key` makes a re-registration replace its entry) or `ctx.owned(kind, off)`. Declare every member in `sdkX.surface`, and give each `registers` member a fixture. The recipe is in `MODULES.md`, "Adding an SDK surface". Guards: vitest `moduleLifecycle`, e2e `module-lifecycle`. (`lifecycle.js`, `context.js`, `tests/fixtures/sdkLifecycleFixtures.js`)
- **Journal an async registration synchronously, before the import.** A disposer recorded inside an `import().then` lands in the next journal when an unload comes first, and the registration outlives the module. (`nodes.js`: `registerNodeDefs` is the pattern)
- **A core subsystem acting for a module outside the api records its undo with `trackModuleResource(moduleId, kind, undo)`.** Kit entities and loaded models are otherwise left behind at unload. (`../moduleSDK.js`, `../modelLoader.js`: `releaseModelsOf`)

## Replication contracts
- **Camera and sound members (`flyTo`, `playSound`, `followCam`) stay local.** A peer's module must never move your camera.
- **Physics mutations stay initiator-only.** A module forwards inputs with `api.send` and the stepping peer applies them. (`physics.js`)
- **Value-node and script-node evaluators are pure functions of (data, time); never stream their outputs.** Values are not sent, every peer derives them. (`nodes.js`: `registerValueNode`)
- **`api.peerVars` only ever writes the caller's own row.** One writer per row is what makes per-player counting immune to the shared-add race. (`peerVars.js`: `setMine`)
- **`registerNodeDefs` seeding stays absent-only, and teardown removes only a def still equal to what was seeded.** User edits to a replicated def must survive reloads and unloads. (`nodes.js`)
- **The caller states a local pulse with `{replicate: false}`.** Core cannot infer it: a module spells its scope its own way and `replicatesPulse` only knows `perPlayer`. (`flow.js`, `../flowRuntime.js`: `replicatesPulse`)
- **Extensions to the effect call stay additive (the fifth `ctx` argument).** An effect written with four parameters must behave unchanged.
- **Selection members read the `selectedObjects` set, never the sticky primary.** `selectedObject` keeps the last object after deselect. (`viewer.js`)
- **Storage stays JSON under `tp:mod:<moduleId>:<key>`.** Modules that fall back to localStorage on an older core write the same key. (`storage.js`)

## Flow and game seams
- **A Game-category node stays core only if it is shell (state, round, time, variables, per-player rows).** A node that encodes one mechanic's shape (collectibles) is a module; core's job is the seams.
- **Round rules are folded in core, not in modules.** The `trigger` on a module effect or value ctx goes through `moduleTriggerInfo` / `freshStamp`; a module stamps `perRound` and never does round arithmetic. `nodeValue` reads a core Latch's round-aware state and `whilePlaying` works on any effect node: do not reimplement either. (`../flowRuntime.js`, `flow.js`: `nodeValue`)
- **The api has two clocks (session ms and seconds of day): never add a third.** (`core.js`, `../gameState.js`: `roundCutoff`)
- **A module effect node pins its target's pose.** The runtime re-seats an effect target's base every frame, so an object that must move (a walking enemy) is named through a `target` object input on a value node instead.
- **A module node that counts stamp edges needs a first-sight rule.** Record when the node was first seen and treat older stamps as history, as `actionSeenAt` does: a joiner seeds while the trigger log is empty, history lands later, and a sweep would bank a point per already-collected object. (`../flowRuntime.js`: `actionSeenAt`)
- **There is no `api.spawn`, by design.** A module authors core's `spawn` node. A spawned copy is a transient clone with no flow nodes, alive only while the sim runs, and a `nodetrigger` carries only `{id, t}`, so per-copy state cannot ride the trigger log.
- **A module's node-data write is one undo entry over the per-node wire.** `setNodeData` records one `flownodes` data entry and `setNodesData` one across graphs; the wire stays per-node `nodedata`, with no batched type. Undo replays in reverse (a batch may write a node twice), and a key absent before undoes to `{key: undefined}` because `nodedata` cannot delete keys. (`flow.js`: `setNodesData`)
- **Every `onChange` seam goes through `coalescedSubscribe` and `owned`.** Arriving peer edits are one task each, so an uncoalesced handler runs per edit; the seam must also die with the module. Placement uses the one `flowLayout.freeRegion` copy. (`flow.js`, `game.js`, `peerVars.js`, `../coalesce.js`)
- **When a scene switch leaves a module behind, core scopes its levels, help, settings, Restart, music, spawn and play contract.** `api.inScene()` covers only the module's own drawing and listening, so a new shell registration needs core-side scoping. (`game.js`, `scene.js`: `inScene`)
- **Prefer sharing the scene over new SDK surface between modules.** Data (`userData.play`) plus a function record on the publisher's persistent scene-root group, never serialized, is the inter-module seam.

## Pointer and toolboxes
- **`pointerRay()` hands out a fresh instance per call, and the VR ray comes from `vrControls.pointerHandRay`.** A caller may keep the ray it was given. (`pointer.js`: `pointerRayNow`)
- **VR's trigger has no editor mode and offers every click handler.** `modes` on `registerClickHandler` filters desktop and touch only; absent means interact and play. (`scene.js`, `registries.js`: `normalizeClickModes`)
- **Keep the toolbox filter in `buildToolboxItems`, the one builder the sidebar and the viewport menu share.** An absent `sidebar` option means listed, so existing modules stay unchanged. (`../moduleToolboxes.js`)
- **Opening a toolbox also dismisses the Modules manager.** It is the one chrome that can cover a toolbox. (`ui.js`)
- **`openToolboxes` holds state for sessionless toolboxes only.** Core panels that render from their own session stores are deliberately not moved onto it. (`../moduleToolboxes.js`, `../cloudMount.js`)

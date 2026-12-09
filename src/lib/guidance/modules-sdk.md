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

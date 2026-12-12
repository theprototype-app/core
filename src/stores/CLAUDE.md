# Stores: rules

Svelte stores shared by the app (`appStore`, `sceneStore`, `flowStore`).

## Flow graphs
- **Treat `flowGraphs` as the source of truth.** It is keyed `'scene'` or an object uuid; `flowNodes` / `flowEdges` are only the editor's view of the active graph (`activeGraphId`), kept in sync by a mirror. (`flowStore.js`: `flowGraphs`)
- **Keep the mirror in this leaf store.** `history.js` imports `flowRuntime`, so the mirror cannot sit behind a module that imports history.
- **Read the whole world through `allNodes()` / `allEdges()`.** The nodes they return carry a runtime-only `__graph` tag: never save or send it. (`flowStore.js`: `findNodeAnyGraph`, `updateGraph`)

## Selection
- **Ask "is something selected" of the `selectedObjects` set, never of `selectedObject`.** `selectedObject` is `writable([])` (truthy when empty) and keeps the last object after a deselect so the open inspector stays filled; if you must test it, test `?.uuid`. (`sceneStore.js`: `selectedObject`, `selectedObjects`)
- **Watch the set to react to a deselect.** `deselectObject()` clears only `selectedObjects`.
- **A `derived` store that reads `userData` lists `objectsGroup` as a dependency.** THREE trees are not reactive: the poke after a write is the only signal.

## Single writers and seams
- **Write `playPointerFree` only from `src/components/hud/HudLayer.svelte`.** It is a substate of `isLocked === true`; a second writer fights the HUD's cleanup. (`sceneStore.js`: `playPointerFree`)
- **Open a Configure Scene section from elsewhere with `openSceneSection(label)`.** It is the one deep link seam (with `inspectorScrollTo`). (`appStore.js`: `openSceneSection`)

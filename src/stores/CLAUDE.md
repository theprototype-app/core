# src/stores: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## What each store holds
Files: `src/stores/appStore.js:304` (`openSceneSection`), `src/stores/sceneStore.js`, `src/stores/flowStore.js:12` (`flowGraphs`)
- `appStore` holds the UI panels, userdata, the peers instance, toasts, action-toasts, the notification center stores and `modulesOpen`.
- `openSceneSection(label)` with `inspectorScrollTo` is the Configure-Scene deep link seam. Use it to open a scene section from elsewhere.
- `sceneStore` holds the three refs (`objectsGroup`, `TControls`, `camera`, `renderer`), selection, locks and VR state (including `vrFlying` and `vrSnapAngle`).
- `flowStore` also holds cursors, `customNodeDefs`, `scriptErrors` and the sync flags.

## Flow graphs: source of truth and the editor mirror
Files: `src/stores/flowStore.js:12` (`flowGraphs`)
- `flowGraphs`, keyed `'scene'` or an object uuid, is the source of truth for flow graphs (graphs are per-object documents).
- The legacy `flowNodes` / `flowEdges` are only the active graph's editor view (`activeGraphId`), kept in sync by a mirror.
- The mirror lives in this leaf store and must stay here. Why: `history.js` imports `flowRuntime`, so the mirror cannot sit behind a module that imports history.
- Whole-world reads go through `allNodes()` / `allEdges()`; the nodes they return carry a runtime-only `__graph` tag.
- Other entry points: `findNodeAnyGraph`, `updateGraph`, and the restore and clear functions.

## playPointerFree has one writer
Files: `src/stores/sceneStore.js:43` (`playPointerFree`)
- `playPointerFree` is a substate of `isLocked === true`, written only by `src/components/hud/HudLayer.svelte`. See src/lib/guidance/game.md, "Menu input mode during play".

## A derived store that reads userData must depend on objectsGroup
Files: `src/stores/sceneStore.js:19` (`selectedObject`)
- A `derived` store reading `userData` lists `objectsGroup` as a dependency. Why: THREE trees are not reactive; the post-write poke is its only signal.
- "Is something selected" reads the set, never the sticky `selectedObject`.

## selectedObject is sticky; the selectedObjects set is authoritative
Files: `src/stores/sceneStore.js:19` (`selectedObject`), `src/lib/objectActions.js:860` (`duplicateSelection`), `src/stores/appStore.js:37` (`inspectorPinned`)
- `selectedObject` is `writable([])` (truthy when empty) and keeps the last object after deselect, for the open inspector. "Has selection" needs `?.uuid`.
- `deselectObject()` clears only the `selectedObjects` set: anything reacting to deselection (flow scope-follows-selection, the desktop outline) watches the set.
- Creation paths (createGeometry/Light/Group, addImported) populate the set too. The outline traverses each member's child meshes (OutlineEffect renders meshes only). `duplicateSelection` toasts on an empty set (locked-view, set empty and primary peer-locked, is the one fall-through).
- A plain viewport click only selects. Properties open on double-click, the context-menu "Properties" entry, the object list, or always when `inspectorPinned` (pinned + deselect falls back to the Scene inspector via closeSelectionInspector).

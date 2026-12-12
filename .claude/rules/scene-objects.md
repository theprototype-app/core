---
paths:
  - "src/lib/history.js"
  - "src/lib/objectActions.js"
  - "src/lib/objectMenu.js"
  - "src/lib/objectOrigin.js"
  - "src/lib/shortcuts.js"
  - "src/lib/spline*.js"
  - "src/lib/noise.js"
  - "src/lib/customGeometries.js"
  - "src/lib/geometryParams.js"
  - "src/lib/geometryEdit.js"
  - "src/lib/terrainCarve.js"
  - "src/lib/flattenActions.js"
  - "src/lib/cameraObjects.js"
  - "src/lib/cameraPreview.js"
  - "src/lib/annotationsHandler.js"
  - "src/lib/lodGroup*.js"
  - "src/lib/lodLevelEdit.js"
  - "src/lib/tinyMarkers.js"
  - "src/components/menu/LodGroupPanel.svelte"
---
# Scene objects: rules

Scope: undo history kinds, the object menu, transform origin, splines, terrain, scene cameras, notes, LOD groups and tiny-object markers.

## History and shortcuts
- **Test direction by identity in a history kind handler.** `applyState(entry, state)` passes `entry.before` or `entry.after`, so test `state === entry.before`; a flag read off `state` makes redo restore `before` while undo looks perfect. A handler cloned as a template brings this bug. (`history.js`, `shaderSync.js`, `hudSync.js`)
- **Do not record from inside an applier.** Recording is muted while an entry is applied, so a write made there leaves no entry. (`history.js`: `recordEntry`)
- **Keep a snapshot entry under `SNAPSHOT_LIMIT`.** The cap is 5 MB of serialized object per entry.
- **Register a shortcut once in the `shortcuts` registry.** It is both the key binding and the Settings list.
- **Build the object context menu only in `buildObjectMenuItems`.** Controls' menu and the viewport "Selected" submenu share it, and counted labels act on the selection set. (`objectMenu.js`)

## Transform origin
- **Keep the origin as `userData.origin`, never baked into vertices.** As userData it replicates, saves and undoes for free; baking rides meshgeo, which stamps `faceEdited` and locks the parametric Geometry rows. (`objectOrigin.js`)
- **Bake the origin only onto an export clone.** glTF carries only TRS: scale then rotate the offset, and shift children too. (`bakeOriginForExport`)
- **Read the origin inline in `flowRuntime` and `animationPreview`.** Importing objectOrigin closes the cycle flowRuntime, objectOrigin, history, flowRuntime. (`flowRuntime.js`: `originPivotOf`, `spinPositionAbout`)
- **Leave colliders and dynamics alone.** A dynamic body rotates about its centre of mass, not the origin.

## Visibility
- **Call `sceneStore.noteVisibility()` after any flip of a three.js `visible`.** Nothing observes `visible`; the object list's hidden marker reads `visibilityRevision`, which only that call and a poke flush advance. A flow effect calls it only when the final visibility changes. It is local, never on the wire.

## Splines
- **Write a spline only through `applySplineEdit`, `streamSplineEdit` or `commitSplineEdit`.** The record lives on `userData.spline` (rides toJSON and GLTF extras); the `splineedit` message carries the record only and receivers rebuild deterministically; commit adds the `'spline'` history kind. Property setters use the same path. (`splineTool.js`)
- **Map radius with the curve's own parameterisation.** `radiusAt` reuses CatmullRomCurve3's segment mapping and every arc-length sample converts through `getUtoTmapping`. (`splineTube.js`)
- **Make no `vrControls` edits for splines.** VR support rides the generic hook registries. (`splineEdit.js`)

## Noise and terrain
- **Never add a transcendental to `noise.js`.** It imports nothing and uses only `+ - * /`, `Math.floor`, `Math.imul` and integer bit ops; IEEE-754 does not pin sin, cos, exp or pow across engines, and terrain from `{seed, params}` must be bit-exact on every peer.
- **Replicate terrain through the `Terrain` entry's `build` hook only.** The existing `geometry` message, `'geometry'` history kind and `userData.geometryParams` carry it; add no message type or history kind. (`geometryParams.js`, `customGeometries.js`: `terrainGeometry`)
- **Skip the displacement loop at `amplitude: 0`.** The result must be byte-identical to the flat plane; feeding zeros is not.
- **Keep terrain segments capped at 48.** 18 * seg^2 floats must stay under the 45,000-float meshgeo live-preview budget a sculpt stroke streams.
- **Tile bigger worlds with `offsetX`/`offsetZ` params on a shared seed, not a transform.** A moved tile samples the noise in its own frame and seams.
- **Read `userData.terrain` before the `geometry.type` fallback.** Custom builders bake to a plain BufferGeometry, so the type resolves nothing. (`geometryEdit.js`: `geometryParamsOf`)

## Flatten (carve and drape)
- **Convert the spline with `splineInFrameOf` before carving.** The record lives in the spline mesh's frame; the raw record flattens a plausible strip at the origin. (`terrainCarve.js`)
- **Keep at least two samples per reach in `carveAlongSpline`.** Coarser, distance to the nearest sample overstates distance to the curve and the strip grows unflattened bites.
- **Keep `terrainCarve` pure; only `flattenActions` touches scene, wire, undo or toasts.** Carve commits one positions-only `commitMeshGeoSnapshot`; drape commits through `commitSplineEdit`. They use different existing channels, so do not merge them or add wire.
- **Hold the armed spline in the store, not the selection.** The partner click changes the selection on its way through. A hit on the wrong kind keeps the mode armed with an explanation. (`flattenActions.js`: `startFlattenPick`)
- **Reach `flattenActions` by dynamic import from `objectMenu`.** A static import pulls the leaves into history's import subtree.
- **Use terrain vocabulary ("Flatten terrain along this"), never "Road".** Racing or lap logic belongs to a module, not core.

## Scene cameras and notes
- **Model a scene camera as a marker mesh with `userData.camera`, written only by `setCameraFor`.** Replication, undo, sessions and prefabs then need nothing new. (`cameraObjects.js`)
- **Run `normalizeAnnotation()` at every store boundary.** Old saves and old peers load with defaults. (`annotationsHandler.js`)
- **Send the whole annotation and spread the base on save.** `{type:'annotation', op:'set'}` carries the full object so a newer peer's fields survive an edit.
- **Prune orphan notes only after the grace period, and mark edits dirty with `markAnnotationsDirty`.** `sweepAnnotations` re-keys scene-root anchors by `objectName` first.

## LOD groups
- **Never put a THREE.LOD node in the tree.** objectsGroup is the replicated document and a mixer binds by node name, so three copies freeze two. The group is `userData.lod`, applied at render time through `registerLodPass`: a per-mesh geometry swap, so picking, physics and serializers see LOD0. (`lodGroup.js`, `lod.js`)
- **Replicate a group as `objectParameters {parameter: 'lod'}` and undo it through the `props` kind's `lod` key.** One threshold drag is one history entry and one message. (`lodGroupActions.js`: `setLodGroup`, `wireValidate.js`)
- **Keep level preview, the level overlay and the current level local.** Never replicate or save them; an implicit group from a pack row's `lods` is not saved either. (`lodGroupCore.js`: `groupFromPackLods`)
- **Divide thresholds by the governor's `lodBias` and keep `LOD_HYSTERESIS`.** `screenSize` is projected bounding-sphere height over viewport height; hysteresis stops a head bob flipping levels. Suites: `lod-group`, `lod-panel`, `lod-real-packs`, `vr-props-panel`.

## Tiny objects
- **Draw the click target of an object with no size left.** A hit proxy alone helps nobody: users click where the shape was. Markers are scene-root and local, never in objectsGroup. (`tinyMarkers.js`)
- **Gate the dot on device pixels and world size, not css px.** `wantsTinyDot` needs under 2 device px and under 5 mm; 8 css px at a high DPR is a visible part. Test stand-ins on a phone viewport. Suite: `edit-cat-squares`.

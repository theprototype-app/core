# scene-objects: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Core object modules
Files: `src/lib/objectActions.js`, `src/lib/geometries.svelte.js`, `src/lib/snapping.js:22`, `src/lib/shortcuts.js:146`
- `objectActions` and `geometries.svelte.js` are the object action and parametric geometry modules. `snapping` owns gizmo snapping.
- The `shortcuts` registry is both the key bindings and the Settings list: register a shortcut once there.

## History kinds
Files: `src/lib/history.js:626` (`recordEntry`), `:23` (`LIMIT`), `:24` (`SNAPSHOT_LIMIT`)
- `history` is a kind registry: create / delete / group / material / props / transformSet / verts / animimport / geometry / meshgeo / selection (other modules add `flowgraph`, `flownodes`, `joint`, `look`, `anim`).
- Recording is auto-muted while an entry is being applied.
- Snapshot cap: 5 MB of serialized object per entry (`SNAPSHOT_LIMIT`).
- The `'selection'` kind rules: see src/lib/guidance/mesh-edit.md, "Selection commands, picks and session cancel".

## Object context menu
Files: `src/lib/objectMenu.js:273` (`buildObjectMenuItems`)
- `buildObjectMenuItems` builds the one object context menu, shared by Controls' direct menu and ViewportMenu's "Selected" submenu.
- It is selection-aware: counted labels act on the set. It includes Group selection, Physics > Weld / Hinge, and Sculpt terrain.

## Per-object transform origin
Files: `src/lib/objectOrigin.js:174` (`bakeOriginForExport`), `src/lib/meshEdit.js:559` (`vertexSelectionWorldPoint`), `src/lib/flowRuntime.js:692` (`originPivotOf`), `:715` (`spinPositionAbout`)
- The origin is a local pivot offset on `userData.origin`, so it replicates, saves and undoes for free (like `userData.physics`).
- It is deliberately not baked into vertices. Why: baking rides meshgeo, which stamps `faceEdited` and would lock the parametric Geometry rows forever.
- Presets: bottom / centre / median / world / children, plus `vertexSelectionWorldPoint()` in meshEdit for a hinge point.
- `bakeOriginForExport` bakes onto an export clone. Why: glTF carries only TRS. Scale then rotate the offset, and shift children too.
- `attachMultiPivot` serves one object when it has an origin. Flow Spin / Orbit turn about it, and joints anchor on it.
- `originPivotOf` / `spinPositionAbout` are exported from flowRuntime for headless coverage and read userData inline. Why: importing objectOrigin would close the cycle flowRuntime -> objectOrigin -> history -> flowRuntime. `animationPreview` reads it inline for the same reason.
- Colliders and dynamics are deliberately untouched: a dynamic body rotates about its centre of mass.

## Possess, shadows, palette
Files: `src/lib/possess.js:26`, `src/lib/shadowDefaults.js:35`, `src/lib/palette.js:25` (`paletteColorFor`)
- `possess`: tank-controls drive of any object with a chase / orbit camera. Possessing = selecting. One undo entry per ride.
- `shadowDefaults`: an objectsGroup sweep sets castShadow / receiveShadow on every mesh. Opt out with `userData.shadow = false`.
- `palette`: `paletteColorFor(uuid)` gives deterministic default colors.

## Draw mode and splines
Files: `src/lib/drawMode.js:18` (`drawTool`), `src/lib/splineTube.js:316` (`radiusFromDrag`), `src/lib/splineTool.js:333` (`commitSplineEdit`), `src/lib/splineEdit.js:262` (`isSplineProxy`)
- `drawMode` holds `drawTool` `'freehand'|'spline'` (the toolbar tool switch).
- `splineTube` is a pure variable-radius tube builder. The sweep is hand-rolled. Why: TubeGeometry sweeps one radius.
- `radiusAt` reuses CatmullRomCurve3's own `(n-(closed?0:1))*t` segment mapping, and every arc-length sample converts u -> t through `getUtoTmapping`. It also has normal-tested end caps, insert/remove point, and `radiusFromDrag` (multiplicative response).
- `splineTool`: click placement with a live tube preview. The result is a "Spline" mesh carrying its record on `userData.spline`, which rides toJSON and GLTF extras like `__uuid`, so late joiners can edit it too.
- One write path for splines: `applySplineEdit` / `streamSplineEdit` (throttled) / `commitSplineEdit` (+ the `'spline'` history kind). The `splineedit` message carries the record only; receivers rebuild deterministically. Properties setters go through the same path.
- `splineEdit` is the session: a scene-root handle group (point / radius / insert-marker InstancedMeshes), the gizmo on an `isSplineProxy` for position, a vertical drag on the amber dot for per-point radius, a span-marker click inserts, right-click deletes.
- Spline VR support rides the generic vrControls hook registries; make no vrControls edits for it.

## Deterministic noise and procedural terrain
Files: `src/lib/noise.js:73` (`fbm2`), `src/lib/customGeometries.js:151` (`terrainGeometry`), `src/lib/geometryParams.js:10`, `src/lib/geometryEdit.js:75` (`geometryParamsOf`)
- `noise` imports nothing: `hash2i` / `valueNoise2` / `fbm2`. It is value noise with a smoothstep polynomial, using only `+ - * / Math.floor Math.imul` and integer bit ops. Never add a transcendental. Why: IEEE-754 does not pin sin/cos/exp/pow across JS engines; this is what makes a terrain built from `{seed, params}` bit-exact on every peer.
- fbm normalises by the amplitude sum, so `octaves` buys detail and not height.
- Terrain = `terrainGeometry` in customGeometries + a `Terrain` entry in `GEOMETRY_PARAMS` carrying an optional `build` hook. The hook is the whole replication story: the existing `{type:'geometry', uuid, gtype, params}` message (about 240 bytes), the `'geometry'` history kind and `userData.geometryParams` riding toJSON + GLTF extras. No new message type, no new history kind; a late joiner rebuilds from the object's own stamp.
- It is a PlaneGeometry rotated flat then displaced in Y only. `amplitude: 0` must be byte-identical to the flat plane, epsilons included: the loop is skipped, not fed zeros.
- Segments cap at 48. Why: 18 * seg^2 = 41,472 floats is under the 45,000-float meshgeo live-preview budget a sculpt stroke streams (meshBudget raised the commit ceiling, not that one).
- Bigger worlds tile on a shared seed plus per-tile `offsetX/offsetZ`. These are params, not a transform. Why: a moved tile samples the noise in its own frame and seams.
- `geometryParamsOf` reads `userData.terrain` before the `geometry.type` fallback and derives size/segments from the mesh. Why: createGeometry bakes every custom builder into a plain BufferGeometry so toJSON carries real vertices; the type fallback resolved nothing and a terrain had no Geometry section.

## Flatten: terrain carve and spline drape
Files: `src/lib/terrainCarve.js:106` (`carveAlongSpline`), `src/lib/terrainCarve.js:76` (`splineInFrameOf`), `src/lib/flattenActions.js:52` (`carveTerrainAlong`), `src/lib/flattenActions.js:139` (`drapeSplineOnto`), `src/lib/flattenActions.js:233` (`startFlattenPick`)
- `terrainCarve` is a leaf (THREE + splineTube). `carveAlongSpline` is pure and the caller commits (the uvUnwrap backend shape). Why: property-testable with no GL and no scene.
- It buckets arc-length `getSpacedPoints` into an XZ hash grid (cell = width/2 + shoulder) so each vertex tests O(1) samples. The sample count is floored at two per reach. Why: coarser, a vertex sits between two samples, its distance to the nearest sample overstates its distance to the curve, and the road grows unflattened bites.
- Options: flatten/lower/raise, clearance, and a curvature bank clamped to a quarter of the width.
- `splineInFrameOf` is load-bearing. Why: a spline's record lives in the spline mesh's frame (`finishSpline` re-seats it on the centroid), so carving the raw record flattens a strip at the origin, a plausible road in the wrong place.
- `flattenActions` holds the callers and is the only half that touches the scene, the wire, undo or a toast. Flatten is one menu category with two directions.
- `carveTerrainAlong`: the ground conforms to the spline. One `commitMeshGeoSnapshot`, positions-only. Why: the carve moves Y and never changes the vertex count.
- `drapeSplineOnto`: the spline conforms to the ground. Each control point drops onto the target and rests with the tube bottom on it (hit + that point's radius), casting upward for a point that started underground. It commits through `commitSplineEdit`, so the `splineedit` message and the `'spline'` history kind carry it.
- They are not variants of one op: one writes geometry, the other writes the record, so they replicate and undo through different existing channels and neither needs anything new on the wire.
- Both choose their partner by a viewport click, not a menu of names: `flattenPicking` + `startFlattenPick` / `flattenPickClick` / `cancelFlattenPick` (the `snapAnchorPicking` shape), with one Scene intercept for both.
- The armed spline is held in the store, not read from the selection. Why: the partner click changes the selection on its way through, so a later read flattens the wrong pair.
- A hit on the wrong kind of object keeps the mode armed with an explanation. Why: unlike the snap/pivot picks, this one can genuinely be pointed at the wrong thing.
- flattenActions is reached by a dynamic import from objectMenu (primed by the Inspector while a spline is selected). Why: it keeps the leaves out of history's import subtree.
- Scope, settled: conforming a heightfield to a curve is a general world-building operation (roads, rivers, footpaths, trenches, ledges, building pads), so it lives in core and reads in terrain vocabulary: "Flatten terrain along this", never "Road".
- The lap logic (`roadGates.js`: `checkpointsFor` on arc length, `progressAlong`, a quadrant anti-cheat against farming laps by reversing over the line) is racing rules and was removed from core; the race module owns it. Why: it made every spline in every scene sprout a Road menu for one game, and an installable module cannot import core anyway. The old code is commit 233c707; the reasoning is in the 21-C plan.
- Constraints behind that call: a module cannot add object-menu entries today (`registerMenu` is a sidebar button), and there is no `api.commitGeometry`, so making the carve a module would mean designing both seams first.

## Scene cameras
Files: `src/lib/cameraObjects.js:80` (`setCameraFor`), `src/lib/cameraHelpers.js:19`, `src/lib/cameraPreview.js:234` (`campreview`), `src/components/CameraPreview.svelte`
- A scene camera is a marker mesh carrying `userData.camera` (kind / fov / orthoSize / near / far / aspect / guide). Why: replication, undo, sessions and prefabs need nothing new.
- `setCameraFor` is the one write path (props history + objectParameters + poke, the `setPhysicsFor` precedent).
- Scene-root frustum wireframes follow their markers (the colliderHelpers pattern); `showCameraFrustums` is a local pref.
- Preview mounts a real persp/ortho camera as threlte's default (`CameraPreview.svelte`). Control = WASD/mouse flying that writes the pose back as one undo entry. It has a letterbox FramingGuide and Capture (offscreen render at the framing aspect).
- `campreview` presence is replicated, with Join in Users.

## Scene notes (annotations)
Files: `src/lib/annotationsHandler.js:97` (`normalizeAnnotation`), `src/lib/annotationsHandler.js:486` (`focusAnnotation`), `src/lib/annotationsHandler.js:677` (`sweepAnnotations`)
- Model: `{id, objectUuid, objectName, offset, text, name, color, shape, label, author, authorKey, camera, follow, ts}`. `text` stays the description.
- One `normalizeAnnotation()` runs at every store boundary, so old autosaves, old .tpscene files and old peers load with defaults.
- The wire shape is unchanged: `{type:'annotation', op:'set'}` carries the whole object and saves spread the base. Why: a newer peer's fields survive our edit.
- `authorKey` is a stable per-device key. 'Me' is display-only (`displayAuthor`); a saved file always shows the owner's nickname; renaming yourself re-stamps your own notes.
- `noteMarkers` = per-frame screen positions published from the render stage for the DOM marker layer.
- `followingNote` + `startNoteFollow` / `tickNoteFollow` = the local follow session. It translates camera and orbit target by the pin delta, so the viewer's own orbit offset survives; handover via `cameraClaim`.
- `visitedNote` = where you are with no card open. `focusAnnotation` = go there without opening (the `noteDoubleClickToOpen` pref).
- `sweepAnnotations` re-keys scene-root anchors by `objectName` and prunes orphans only after a 3 s grace.
- Annotation changes mark the autosave dirty via `markAnnotationsDirty`.

## Other object leaves
Files: `src/lib/geometryEdit.js:75`, `src/lib/geometryParams.js`, `src/lib/lightParams.js`, `src/lib/avatarModel.js`
- `geometryEdit` + `geometryParams`: parametric geometry editing. `lightParams` also holds the local shadow-quality caps.
- `avatarModel`: avatar defaults, the photo-card rule, per-shape hat anchors.

## A visible flip must call noteVisibility
Files: `src/stores/sceneStore.js:326` (`noteVisibility`), `src/stores/sceneStore.js:324` (`visibilityRevision`), `src/components/menu/Objects.svelte:33` (`isHidden`), `src/lib/commandsHandler.svelte.js:662` (`noteVisibility()` call)
- Any code that flips a three.js `visible` must call `sceneStore.noteVisibility()`. Why: `visible` is a plain field nothing observes, so the object list's hidden marker reads `visibilityRevision`, which only that call and a poke flush advance.
- `noteVisibility()` is coalesced to one bump per microtask.
- A flow effect calls it only when the final visibility differs from the last tick.
- `visibilityRevision` is local and never goes on the wire.

## Preview windows cascade through clearStep
Files: `src/lib/dragWindow.js:98` (`clearStep` option), `src/components/editors/FilePreviewWindow.svelte:850` (`clearStep: index * 28`)
- Preview windows cascade under the clear-the-toolbar move through `dragWindow`'s `clearStep`.
- The step is 28 px and holds at 1280x720. Suite `preview-animation` covers it.

## LOD groups: data shape and render-time swap
Files: `src/lib/lodGroupCore.js:93` (`normalizeLodGroup`), `src/lib/lodGroup.js:951` (`registerLodPass` call), `src/lib/lod.js:136` (`registerLodPass`), `src/lib/lodLevelEdit.js:11` (`isLodLevelProxy`), `src/components/menu/LodGroupPanel.svelte`
- The files: `lodGroupCore.js` is pure (with vitest), `lodGroup.js` is the runtime, `lodGroupActions.js` is the write path, plus `lodLevelEdit.js` and `menu/LodGroupPanel.svelte`.
- Never put a THREE.LOD node in the tree. Why: objectsGroup is the replicated document, and an animated item's mixer binds by node name, so three copies would freeze two.
- A group is `userData.lod = {mode: auto|forced, forced?, bias?, cull?, levels: [{source: self|pack|generated|explorer|object, ref?, ratio?, screenSize, offset?, material?}]}`.
- The group is applied at render time through lod.js's `registerLodPass` seam.
- A level whose meshes match by node name is a per-mesh geometry swap on the same tree: LOD0's own material stays, animation keeps playing, and picking, physics and serializers see LOD0.
- A level that is an unrelated model is a scene-root local substitute. Culled means hidden for that render.

## LOD thresholds and pack rows
Files: `src/lib/lodGroupCore.js:43` (`defaultScreenSizes`), `src/lib/lodGroupCore.js:34` (`LOD_HYSTERESIS`), `src/lib/lodGroupCore.js:239` (`groupFromPackLods`), `src/lib/lodGroupCore.js:277` (`thresholdsOf`)
- `screenSize` is the projected bounding-sphere height divided by the viewport height (Unity's transition height).
- Defaults are 25 % and 10 %; `defaultScreenSizes` multiplies by 0.4 per level (0.25, 0.10, 0.04 for three levels). An earlier note gave 0.30/0.12/0.04 for three levels, which the code does not produce.
- Hysteresis is 15 %. Why: a head bob switches once.
- The governor's `lodBias` divides every threshold.
- A pack row's `lods: [{file, ratio}]` becomes the placed piece's group.
- A piece placed before its pack had lods gets an implicit group from the row. The implicit group is not saved.

## LOD replication, undo and local state
Files: `src/lib/lodGroupActions.js:35` (`setLodGroup`), `src/lib/wireValidate.js:673` (`parameter === 'lod'`), `src/lib/objectActions.js:1028` (`props` undo of `lod`), `src/lib/lod.js:498` (`levels`), `src/lib/vr/panels.js:201` (VR props panel LOD row)
- Replication is `objectParameters {parameter: 'lod'}`. wireValidate constrains only that parameter.
- Undo is the `props` kind's `lod` key.
- A threshold drag is one history entry and one message.
- The level preview, the "Show LOD level" overlay and the current level are local, never replicated.
- `api.lod` handles have `force(n)` and `levels()`. The VR props panel has a LOD row.
- Suites `lod-group`, `lod-panel` (two peers), `lod-real-packs` (needs LOD_PACKS_DIR) and `vr-props-panel`.

## A history kind handler reads its direction by identity
Files: `src/lib/history.js:1006` (`applyState`), `src/lib/shaderSync.js`, `src/lib/hudSync.js`
- `applyState(entry, state)` passes `entry.before` or `entry.after` as `state`, so every kind tests `state === entry.before` (scenePost's `look`, animationPreview's `anim`, flowGraphs' `flowgraph`). Why: `shaderSync` read `state.present`, which no graph document has, so redo restored `before` while undo looked perfect.
- A module cloned as a template brings its bugs (`hudSync` copied that line). The new suite covers both kinds.

## Draw the click target of a tiny object
Files: `src/lib/tinyMarkers.js`
- An object scaled to nothing gets a drawn dot (`tinyMarkers.js`), so what is aimed at is what is hit. Why: a 10px hit proxy at the centre alone helps nobody; a user clicks where the shape used to be.

## "Too small to see" is not "under N css px"
Files: `src/lib/tinyMarkers.js:48` (`wantsTinyDot`), `tests/e2e/edit-cat-squares.test.cjs`
- The dot is for an object with no size left: `wantsTinyDot` needs under 2 device px and under 5 mm in the world. The pick proxy keeps its 8 css px rule. Why: 8 css px at DPR 2.6 is a visible 21-device-px part, and small parts were covered by flat 14 px squares in Edit.
- A stand-in drawn over a scene object is measured in device pixels and tested on a phone viewport (`edit-cat-squares` e2e compares named regions in Edit against Interact / Play).

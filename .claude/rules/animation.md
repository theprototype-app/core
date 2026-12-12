---
paths:
  - "src/lib/animationPreview.js"
  - "src/lib/animatedImports.js"
  - "src/lib/onionSkin.js"
  - "src/lib/partKeys.js"
  - "src/lib/tpanim/clipLayers.js"
  - "src/lib/rig/gait*.js"
  - "src/lib/rig/walk*.js"
  - "src/lib/rig/servoCore.js"
  - "src/lib/rig/constraintEdit.js"
  - "src/components/editors/AnimationWindow.svelte"
  - "src/components/editors/CurveGraph.svelte"
---
# Animation: rules
Imported clips, authored clips and their transport, markers, onion skin, the per-frame pose order, walk and servo constraints.

## Data and save
- **Keep the parser choice on `kind` on the wire and on `fileKind` in the undo entry.** `objectfile` carries `kind` `'gltf' | 'fbx'` (absent means gltf, what older peers send); in a history entry `kind` is the history-kind key. (`animatedImports.js`)
- **Save an animated import as its original file bytes, through `animatedImportsSnapshot` / `animatedImportsRestore` only.** `toJSON` and the GLTF exporter cannot carry an AnimationClip; sessions and autosave share this path.
- **Run `normalizeAnimSet` at every store boundary and read keys only through `evaluateClip` / `sampleTrack`.** Old `{from,to,bezier}` saves become two keys there, and runtime, editor and auto-key must agree. (`animationPreview.js`)
- **Write new per-clip data through `editClip`, with absent meaning absent.** Markers replicate, save and undo with the clip and need no channel of their own, and old saves stay byte-unchanged. (`addMarker`)
- **Re-pose in `editClip`, not in each caller.** Every clip edit lands there; the re-pose is skipped while playing, where the tick owns the pose.
- **Read `userData.origin` inline in `animationPreview.js`.** Importing `objectOrigin` closes an import cycle through history and flowRuntime.
- **Walk the whole tree when collecting part clips.** A model inside a group must keep its parts' clips. (`sweepPartsModels`, `resolvePartSets`)

## Transport and timing
- **Keep clip length, retime and playback speed as three operations.** `updateAnim({duration})` moves no keys, `retimeClip` scales the movement, `setSpeed` changes no data; a length field that silently retimed changed a door's speed.
- **Change the current clip only through `switchTransportTo`.** The transport stores its clip, so setting `active` alone shows the new clip while the old one plays.
- **Wrap a drag in `beginAnimGesture` / `endAnimGesture`.** It collapses to one `anim` history entry and one broadcast.
- **Fold elapsed time at the write (`foldElapsed`) and read a parked playhead off `pausedAt` (`parkedPosition`).** Elapsed counts laps, so an unfolded pause parks on the last frame, and reading through the loop wrap turns the end into the start. Keep the exact-boundary case: End really parks at the end. Suite `animation-loop-pause`.
- **Merge `playheads` per frame in `tickAnimationPreview`; drop only entries with no transport.** Rebuilding from the objects that ticked deletes a position one frame after `pause` wrote it.
- **Test marker crossing as the interval travelled, destination inclusive, and on a loop wrap fire the two real pieces (prev..end, start..now).** The naive interval between the two positions is the part not travelled. The test needs a middle marker that must not fire. (`markersCrossed`; suite `animation-markers`)
- **`play(uuid, clip, {from})` takes elapsed time, not a clip time.** `{from: 2, reverse: true}` on a 2 s clip is already finished; start at the end is `{from: 0}`. Likewise `updateKey` only patches existing keys: insert with `addKey`.

## Base pose and key values
- **Compare the cached base against the position the module last wrote, never a recomputed expectation.** The base survives Stop, so a drag between plays must be noticed; `applyOriginPivot` moves a hinged object while posing, so every door would read as moved. Auto-key updates that memory too.
- **Apply the inverse mapping wherever a position key is written.** Position keys are offsets from the first key; auto-key reads a world value, and without the inverse the movement doubles on the next run. Compare "did it move" in the same space. (`channelAnchor`)
- **Keep `channelAnchor` memoised per clip object.** A lookup per channel per posed frame makes the tick miss marker crossings; `editClip` makes a new clip object, so the cache invalidates itself.
- **Seed a fresh track's second key inside the channel's range.** `from + 2` on a channel `setChannel` clamps to 0..1 gives a flat track; toggle to the far end instead.
- **Give an emissive glow a colour.** `emissiveIntensity` multiplies the emissive colour, black by default; a glow with none takes `material.color`, not white.
- **Track moved keys by a move ordinal, not by value after the sort.** With snapping two keys land on one time and a value match drops or duplicates one. (`moveKeys`)

## Editor gestures
- **Freeze derived ranges at gesture start.** A pan reads `viewSpan` once (it is the difference of the two ends the pan writes), and a key drag holds the graph's y range (`frozenRange`). (`AnimationWindow.svelte`)
- **Apply key drags as absolute offsets from the start snapshot.** Incremental drags drift, and Escape re-applies the snapshot.
- **Draw easing tangents before key circles and keep the tangent's `e.button !== 0` guard.** A [0,0] ease puts the control point on its key, and without the guard a right-click eats the context menu. (`CurveGraph.svelte`)
- **Keep the curve and the numeric pad on one easing y range.** The curve allows overshoot past 1; a pad clamped to 0..1 flattens it on touch.

## Onion skin
- **Pose ghosts from `ghostBase`, never `restoreBase`.** `restoreBase` writes the base's opacity over the ghost; each ghost re-asserts its faintness after `poseAt`.
- **Keep `depthWrite: true` and a distinct `polygonOffset` rank per ghost.** The postprocessing passes need the depth write, and coplanar ghosts z-fight the object or each other. Suite `animation-onion`.
- **The clone keeps only `userData.origin` and is lifted into the object's parent frame afterwards.** `poseAt` hinges on the origin and writes a local pose.
- **Dispose only the materials `onionSkin.js` made, never geometry.** The clone shares geometry with the real mesh.

## Pose order per frame
- **Keep the frame order: mixer, script, gait, constraints.** A script's offset must sit on the clip's pose. (`preparePoseStage`, `runPoseStage`, `tickConstraints`; suite `pose-order-96`)
- **Call `forceMixerWrite(part)` for a staged part put back on base, and for staged parts only.** `PropertyMixer.apply` writes only when the mixed value changed, so on a repeated clock the part stays on base and shows base plus offset. Vitest `poseStageWrite`.
- **Give an override layer mixer weight w/(1-w) (`layerMixWeight`); w >= 1 gives 1e6, never Infinity.** three folds normal actions into a weighted mean, and Infinity turns it into NaN. An additive layer uses `w` as it is. Suite `clip-layers`.

## Walk and servo constraints
- **Normalize `walk` through `normalizeWalkFields`.** An older peer keeps the entry verbatim and its legs rest. Suites `walk-65`, `servo-65`; vitest `walk`, `walkPreset`, `servo65`.
- **`walkPreset.js` must not import `constraintEdit.js`.** It would split into its own build chunk; the plan is pure and `makeItWalk` is the write.
- **Standing still, land on the exact home; clock mode steps any foot more than 1 mm off.** Feet are planted per tab, and this is what makes the tabs agree.
- **Never send a flow servo command.** Each peer derives it from the trigger's shared stamp; the newer of the record and the flow command wins. (`servoCore.js`)
- **Stamp a servo goal only on a local edit: pass `stamp: false` on receive.** (`setConstraintsFor`)
- **`stroke` stays out of `dependenciesOf`.** It lives on the driving joint and must run in the joint's pass, before the look_at pair.
- **An object whose flow effects are all `CONSTRAINT_EFFECTS` takes no flow base.** A base captured while posed leaked into every park. (`flowRuntime.js`)

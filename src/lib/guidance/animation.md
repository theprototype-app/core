# animation: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Animated imports
Files: `src/lib/animatedImports.js:1547` (`animatedImportsSnapshot`), `:662` (`clipInfo`), `:645` (`animationState`), `:598` (`sweepPartsModels`)
- Animated imports sync as raw bytes on the `objectfile` message.
- The message carries an optional `kind` `'gltf' | 'fbx'` selecting the parser. Absent means gltf, which is what older peers send.
- The `animimport` undo entry keeps it on `fileKind`. Why: `kind` is the history-kind key.
- `animatedImportsSnapshot` / `animatedImportsRestore` are the one shared save path used by both sessions and autosave. A save carries the original file bytes, base64 chunked at 32k. Why: toJSON and the GLTF exporter cannot carry an AnimationClip.
- `clipInfo(uuid)` exposes the durations that otherwise live only in the mixer record. `animationState(uuid)` is the accessor the Play Animation node reads through.

## Authored animation: clips, tracks, keys
Files: `src/lib/animationPreview.js:293` (`normalizeAnimSet`), `:599` (`evaluateClip`), `:593` (`sampleTrack`), `:493` (`channelApplies`), `:747` (`captureBase`), `:1837` (`clipToThreeClip`)
- An object owns named clips: `animations[uuid] = {clips:{id:{name,tracks,duration,loop}}, active, changedAt}`. Tracks hold keys at absolute clip seconds, and each key carries the `ease` of the segment that follows it.
- `normalizeAnimSet` runs at every store boundary, so a v1 `{from,to,bezier}` save becomes two keys and evaluates identically.
- `evaluateClip` / `sampleTrack` are the one read path (runtime, editor and auto-key).
- Channels: pos / rot / scale, a stepped `visible`, and the look set (opacity, color.r/g/b, metalness, roughness, emissive, light.intensity). `channelApplies` gates them per object.
- `captureBase` / `restoreBase` carry the material state including `transparent` (a render-program change), so Clear preview is faithful.
- The bake skips the look channels. Why: glTF needs KHR_animation_pointer for them. `clipToThreeClip` samples a clip into real KeyframeTracks for GLTF export.
- Rotation honours `userData.origin` (a door swings on its hinge), read inline like flowRuntime. Why: importing objectOrigin closes a cycle.

## Animation timing, transport and sync
Files: `src/lib/animationPreview.js:1399` (`updateAnim`), `:1414` (`retimeClip`), `:2733` (`setSpeed`), `:2684` (`resetPreview`), `:1088` (`beginAnimGesture`), `:2757` (`parkAuthoredAtBase`)
- Timing is three separate things: `updateAnim({duration})` = clip length, moves no keys. `retimeClip` = scale the movement. `setSpeed` = playback rate, no data change.
- Transport lives in `playback` keyed by uuid: clipId, playing, `at` (synced-clock stamp), pausedAt, speed, reverse, `startedFrom`, `rangeIn` + `rangeOut` (the A/B window every peer evaluates). `playheads` is the per-frame readout.
- `stop` returns to `startedFrom`. `resetPreview` is the one that restores the base pose and releases it.
- Both halves replicate: `animdata` (latest-wins on `changedAt`), `animplay`, and `getanim` -> `animations`.
- Undo goes through the `anim` history kind. `beginAnimGesture` / `endAnimGesture` collapse a drag into one entry and one broadcast.
- `parkAuthoredAtBase` (called from `flowRuntime.parkAnimatedAtBase`) keeps a scrubbed pose out of every save.

## Clip markers
Files: `src/lib/animationPreview.js:249` (`addMarker`), `:2797` (`markersCrossed`)
- `Clip.markers = {t,name}[]` is carried by normalizeClip like fps / step. Absent means absent, so old saves are byte-unchanged.
- `addMarker` / `updateMarker` / `removeMarker` / `markersOf` write through `editClip`, so markers replicate, save and undo with the clip and need no channel of their own.
- Crossing is an interval test in the tick between the previous playhead position and this one (`lastHead`, `markersCrossed`), destination end inclusive. Why: a marker under a resting playhead cannot re-fire.
- A loop wrap fires the two real pieces (prev..end, start..now). Why: the naive interval between the two positions is the part not travelled, which fires the late marker never, the early one twice and a middle one spuriously.

## Part clips on re-parsed models
Files: `src/lib/animationPreview.js:355` (`resolvePartSets`), `:2345` (`animationsSnapshot`), `src/lib/partKeys.js`, `src/lib/animatedImports.js:598` (`sweepPartsModels`)
- A set on an inner node of a re-parsed model carries `part` (`partKeys.js`). `resolvePartSets` moves it onto the node after the model lands, and `animationsSnapshot` keeps it while the model stands.
- `sweepPartsModels` and the clipAssets asset source walk the whole tree, so a model inside a group keeps its parts' clips.

## Onion skin
Files: `src/lib/onionSkin.js:136` (`updateOnionSkin`), `:22` (`showOnionSkin`), `src/lib/animationPreview.js:873` (`ghostBase`)
- Onion skin is faint scene-root clones of the selected object at the keys either side of the playhead (the colliderHelpers / cameraHelpers pattern). `showOnionSkin` is a local pref, default off. `updateOnionSkin` runs per frame from Scene's useTask.
- `ghostBase(uuid, object)` is a transform-only, read-only base. Pose ghosts from it. Why: `restoreBase` would write the base's opacity over the ghost.
- `depthWrite` stays true (the documented postprocessing trap). Each ghost owns its material and re-asserts its faintness after `poseAt`.
- The clone keeps only `userData.origin` (poseAt hinges on it) and is lifted into the object's parent frame afterwards. Why: poseAt writes a local pose.
- Disposal frees the materials this module made and never the geometry. Why: the clone shares geometry with the real mesh.

## Clip layers on an imported rig
Files: `src/lib/tpanim/clipLayers.js:132` (`poseLayers`), `src/lib/tpanim/clipLayers.js:107` (`layerMixWeight`), `src/lib/animatedImports.js:934` (`poseLayers` call)
- A `.tpanim` ref can carry `mask` / `additive` / `layer` / `weight`. With all absent it is a plain ref, byte for byte.
- mask keeps the tracks of the named branches. additive is the delta from the first frame.
- Layers play over the transport on the synced clock (`tpanim/clipLayers.js` `poseLayers`).
- three's PropertyMixer folds normal actions into a weighted mean, so an override layer at `w` over a base of 1 needs mixer weight W = w/(1-w) (`layerMixWeight`).
- An additive layer uses `w` as it is. w >= 1 gives 1e6, never Infinity.
- Suite: `clip-layers`.

## One pose order per frame
Files: `src/components/Scene.svelte:485` (`preparePoseStage`), `src/lib/flowRuntime.js:5287` (`preparePoseStage`), `src/lib/flowRuntime.js:5298` (`runPoseStage`), `src/lib/rig/constraintHub.js:50` (`tickConstraints`), `src/lib/animatedImports.js:888` (`forceMixerWrite`)
- The order in Scene's frame task is mixer, then script, then gait, then constraints. Why: a script's offset always sits on the clip's pose.
- `preparePoseStage` puts staged parts back on base before the mixers, `runPoseStage` runs after them, and `constraintHub` runs last.
- Pose-stage trap: `PropertyMixer.apply` writes only when the mixed value differs from last frame's. A staged part put back on base by `preparePoseStage` then stays on base on a repeated clock, and the script adds its offset to that (one frame of base plus offset).
- `animatedImports.forceMixerWrite(part)` poisons the accumulators so the next apply writes. Use it for staged parts only.
- Suites: `pose-order-96`, vitest `poseStageWrite`.

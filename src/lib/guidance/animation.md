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

## Walk on legs: the `walk` constraint
Files: `src/lib/rig/gaitCore.js:55` (`normalizeWalkFields`), `src/lib/rig/gaitRuntime.js:625` (`walkPoseFor`), `src/lib/rig/walkGround.js`, `src/lib/rig/walkLanding.js`, `src/lib/rig/walkPreset.js:93` (`findLegs`), `src/lib/rig/constraintEdit.js:170` (`makeItWalk`)
- `walk` is a constraint kind on the body (`userData.constraints`), normalized by gaitCore.normalizeWalkFields: hull, legs [{foot, home}], stride, stepHeight, stepTime, follow, mode distance | clock. An older peer keeps it verbatim and its legs rest.
- gaitRuntime (rides the constraint chunk) plants the feet per tab and hands them to the legs' ik2 / ikchain as `point` overrides; an ik2 with no pole gets an auto pole, knees up and out.
- The hull lift / tilt is the walk entry's own apply through the runtime's base rule (walkPoseFor); a walk runs first in its stack. On a dynamic body in a running sim only the entries posing its parts run.
- Ground (walkGround): rapier castRayAndGetNormal via physics.colliderOwnerOf (walkers and sensors skipped), scene meshes through a 2 m XZ grid (moved meshes re-boxed once a frame), the ground plane.
- walkLanding at mid-step: normal within 40 degrees, no edge against the surface's own plane, within reach. gaitCore.reachLift clamps the hull lift to every leg's reach band.
- Standing still, a landing aims at the exact home; clock mode steps any foot more than 1 mm off, so the tabs agree.
- Governor: nearest the camera walk, budget max(3 ms, 30 % of the frame), `resetGovernor()`.
- Make it walk = walkPreset.findLegs / planWalk (pure) + constraintEdit.makeItWalk (the write). walkPreset must not import constraintEdit, or it splits into its own chunk.
- nodeIn / hullOf keep the node last found per object, checked on every use.
- Flow node walkonlegs; rig kind walk. Suites: vitest walk, walkPreset; e2e walk-65 (battery), walk-65-lab (films / cost / sync / old).

## `servo` and `stroke` constraint kinds
Files: `src/lib/rig/servoCore.js`, `src/lib/rig/constraintEdit.js:51` (`setConstraintsFor`), `src/lib/rig/constraintCore.js:51` (`CONSTRAINT_KINDS`), `src/lib/flowRuntime.js:654` (`CONSTRAINT_EFFECTS`)
- rig/servoCore.js (pure) = the move as a function of {value, from, at, speed, ease} and sessionNow().
- The live command per servo is the record (adopted whenever it changes: an undo snaps) or a flow command (Set Joint Target, derived per peer from the trigger's shared stamp, never sent); the newer wins.
- constraintEdit.setConstraintsFor stamps a local goal edit (from = where it stands, at = now); `stamp: false` on receive.
- `stroke` lives on the driving joint and orders nothing (dependenciesOf skips it), so it runs in the joint's pass before the look_at pair. It bisects rest to pose and reports f; the runtime notes `held` = f x the servo's value so a new command starts from the stop.
- flowRuntime: an object whose effects are all constraint effects (constraintweight / constrainttarget / jointtarget) takes no flow base. Why: a base captured while posed leaked into every park.
- CONSTRAINT_KINDS order: [..., 'walk', 'servo', 'stroke']. `walkonlegs` is not in servo's CONSTRAINT_EFFECTS (card).
- Suites: vitest servo65, e2e servo-65 (`SERVO_PART=old` + `SERVO_OLD_URL` for an older build).

## An "immediately visible" edit belongs at the choke point
Files: `src/lib/animationPreview.js:1261` (`editClip`)
- Adding a channel, typing a key value, retiming, moving a marker all land in `editClip`. One re-pose there covers them (skipped while playing, where the tick owns the pose).

## A cached starting pose must notice the object moved under it
Files: `src/lib/animationPreview.js:859`, `src/lib/animationPreview.js:927` (`applyOriginPivot`)
- The animation base is captured once per object and survives Stop, so play, stop, drag, play threw the drag away. Compare the object against the position the module last wrote.
- Do not compare against a recomputed expectation. Why: `applyOriginPivot` moves a hinged object while posing its rotation, so every door reads as moved.
- Whatever absorbs a manual pose into the data (auto-key) updates that memory, or the next scrub treats the drag as fresh.

## A relative-value system needs the inverse at every write
Files: `src/lib/animationPreview.js:977` (`channelAnchor`)
- Position keys are offsets from the first key; auto-key records the current world value, so it applies the inverse mapping. Why: otherwise the base is baked into the key and the movement doubles on the next run.
- The "did this channel move" comparison runs in the same space.

## A per-frame hot path cannot afford a find-then-scan
Files: `src/lib/animationPreview.js:977` (`channelAnchor`)
- `channelAnchor` is memoised per clip in a WeakMap; `editClip` builds a new clip object per edit, so it invalidates itself. Why: a track lookup plus key walk per position channel per posed frame thinned the tick on a throttled page, and marker crossings missed markers.

## An onion-skin ghost that coincides with the object hides itself
Files: `src/lib/onionSkin.js:73` (`polygonOffset`)
- A ghost whose world transform matches the object's hides itself. Why: ghosts of a look-only clip sit exactly on the object and two at 28% read as one solid object.
- Each ghost gets a distinct `polygonOffset` rank and keeps `depthWrite: true`. Why: an almost-coplanar ghost z-fights the object or another ghost, and the postprocessing passes need the depth write.

## Fold a counting number before anything reads it as a position
Files: `src/lib/animationPreview.js:2492` (`foldElapsed`), `src/lib/animationPreview.js:2513` (`parkedPosition`)
- The transport stores `pausedAt`, and `elapsedOf` returns time since the run started (7.3 s into a 2 s loop). `clipSecondsFor` takes it modulo the span, but `parkedPosition` adds it to the window start and clamps, so a pause after lap one parked the playhead on the last frame. Fold at the write (`foldElapsed`).
- Keep the exact-boundary case: the End button really parks at the end.

## Merge a per-frame map, do not rebuild it from the active set
Files: `src/lib/animationPreview.js:2803` (`tickAnimationPreview`)
- `tickAnimationPreview` merges into the previous map and drops only what has no transport. Why: `playheads.set(heads)`, with `heads` holding only objects that ticked, deleted a position one frame after `pause` wrote it.

## A "make it visible" default can be out of range
Files: `src/lib/animationPreview.js:1327`, `src/lib/animationPreview.js:664` (`setChannel`)
- A fresh track's second key is `from + 2` only for unclamped channels. Channels `setChannel` clamps to 0..1 toggle to the far end. Why: opacity 1 + 2 clamps back to 1, a flat track. Roughness and colour near 1 were dead too, while metalness (default 0) worked.

## `emissiveIntensity` multiplies the emissive colour, which is black by default
Files: `src/lib/animationPreview.js:483`
- Animating `emissiveIntensity` alone changes no pixels. A glow with no colour of its own takes `material.color`, not white (white loses the object's colour).

## Track moved keys by a tag, not by value after a sort
Files: `src/lib/animationPreview.js:1623` (`moveKeys`)
- Tag each moved item with its move ordinal; the mutator (`moveKeys`) reports where each landed. Why: with snapping, two keys land on one time and a match by value drops or duplicates one.
- `Array.sort` is stable, so identical keys keep their order. Applies to any "delta to N selected things" gesture.

## Capture a derived span at gesture start
Files: `src/components/editors/AnimationWindow.svelte:226` (`viewSpan`)
- A pan freezes `viewSpan` at its start. Why: it is `viewEnd - viewStart`, the two ends the pan writes, so reading it per move widens the view.

## Freeze the graph's value axis while dragging keys
Files: `src/components/editors/AnimationWindow.svelte:463` (`frozenRange`)
- Hold the y range for the gesture (`frozenRange`). Why: it comes from the keys' min/max, so a dragged key moves the pixel-to-value mapping under itself.

## Read a parked playhead off `pausedAt`, not through the loop wrap
Files: `src/lib/animationPreview.js:2513` (`parkedPosition`)
- Why: `(duration/duration) % 1` is 0, so a playhead parked at the end of a looping clip read as the start.

## Every change of the current clip goes through `switchTransportTo`
Files: `src/lib/animationPreview.js:1464` (`switchTransportTo`)
- Why: the transport stores its clip, so setting `active` alone (picking or creating a clip) shows the new clip while the old one plays.

## Clip length, retime and playback speed are three operations
Files: `src/lib/animationPreview.js:1414` (`retimeClip`)
- Keep them split; the destructive one is asked for. Why: a length field that silently retimed changed a door's speed.

## A modal key move needs a way out
Files: `src/components/editors/AnimationWindow.svelte`
- Right-click-to-grab commits on click or Enter; Escape re-applies the drag snapshot.
- Drags are absolute from the snapshot, never incremental, so long multi-key drags do not drift.

## Draw the secondary handle first so the primary wins the press
Files: `src/components/editors/CurveGraph.svelte:241`
- Easing tangents are drawn before key circles. Why: an ease of [0,0] puts control point 1 on its key, which made the key ungrabbable.
- The tangent has the primary's button guard (`e.button !== 0`). Why: else a right-click starts a drag and eats the context menu.

## Two editors on the same numbers must agree on their ranges
Files: `src/components/editors/AnimationWindow.svelte:1813`
- The curve and the 132px numeric pad share one easing y range (widen both or clamp both). Why: the curve allows overshoot past 1 (a bounce); a pad clamped 0..1 would flatten it on touch.

## A loop wrap inverts the "what did the playhead pass" test
Files: `src/lib/animationPreview.js:2854`
- On a wrap, fire markers for the two real pieces. Why: the interval between the two positions is the part not travelled. pingpong needs none of this.
- The test needs a middle marker that must not fire. Why: near-end and near-start markers alone pass with the branch gone.

## `updateKey` patches, `addKey` inserts; `play` `from` is elapsed time
Files: `src/lib/animationPreview.js:1588` (`updateKey`), `src/lib/animationPreview.js:2591` (`play`)
- `updateKey(uuid, track, 0..3, ...)` only patches existing keys and addTrack seeds two; insert with `addKey`.
- `play(uuid, clip, {from})` takes an elapsed offset, not a clip time: `{from: 2, reverse: true}` on a 2s clip is already finished; start at the end is `{from: 0}`.

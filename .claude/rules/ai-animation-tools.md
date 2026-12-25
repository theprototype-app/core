---
paths:
  - "src/lib/ai/timelineTools.js"
  - "src/lib/ai/timelineRun.js"
  - "src/lib/ai/timelineCore.js"
  - "src/lib/ai/timelineShow.js"
  - "src/lib/ai/animStyleCore.js"
  - "src/lib/ai/storyCore.js"
  - "src/lib/cameraMove*.js"
  - "src/lib/ai/rigTools.js"
  - "src/lib/ai/rigToolsRun.js"
  - "src/lib/tpanim/animateParts.js"
  - "src/lib/tpanim/characterTools.js"
  - "src/lib/tpanim/poseCore.js"
  - "src/lib/tpanim/creatureFit.js"
  - "src/lib/tpanim/clipEdit.js"
  - "src/lib/tpanim/clipKeysCore.js"
  - "src/lib/tpanim/clipAssets.js"
  - "src/lib/nodeChannel.js"
---
# AI animation tools: rules

Scope: the timeline, clip, rig and character tools an AI calls, and the clip and key paths they share with the editor.

## Timeline and clip writes
- **Build the whole next document and write it once.** A call adds no new message and no new history kind: it writes through the editor's own setter, so it is one undo step that an older peer applies. Guards: `timelineCore`, e2e `connector-timeline`. (`timelineRun.js`, `timelineCore.js`)
- **Write sequences with `setSequence(id, doc)`, never `createSequence`.** `createSequence` also switches the person's Timeline. (`sequences.js`)
- **Write clips through `writeClip` over `editSet`.** One `anim` entry plus one `animdata` per call. (`timelineRun.js`, `animationPreview.js`)
- **A new motion is a new clip file.** Trim, split, loop, pose and Save as clip file write beside the source, never over it. (`clipEdit.js`: `saveClip`, `saveKeysAsClip`)
- **Do not play a sequence for everyone from a tool.** That stays the game's job (autoplay, a Play Sequence node).
- **Add a new read tool to all four hand-kept read sets.** `list_sequences` and `list_clips` are in `agentCore.js` `READ_ONLY_TOOLS`, `agentLogSummary.js` `READ_ONLY`, `viewerGate.js` `VIEWER_SAFE_TOOLS` and `tests/agent-eval/run.mjs` `READS`; missing one mislabels the call.
- **Keep nested item, track and key shapes as text in the listing, not schema.** Schema copies of every nested field cost more listing bytes than the family may add. (`timelineTools.js`)
- **Keep `timelineRun.js` free of a static `tools.js` import.** Stand-ins and the camera come from the `create` function handed to `timelineTool`; a static import pulls the tools module into the lazy chunk.
- **Tool rotations are degrees; a property track's `rotation` is a quaternion.** The quaternion track is the one Film writes. A channel whose first key is after 0 s starts from the value now.

## Styles and shot lists
- **Keep `mergePlain` on every key-writing path.** A worn style keeps the keys as written in `style.plain`; without the merge, taking the style off does not restore what was keyed. Made keys are ordinary keys marked `made: 'style'`, so an older peer plays the same motion. (`timelineCore.js`)
- **Take a style off by writing `style: null`.** `setSequence` merges patches, so leaving the key out keeps the old style.
- **`edit_sequence {shots}` replaces only the `story: true` tracks.** The camera is `doc.story.camera`. Guard: e2e `agent-style-story`. (`storyCore.js`)
- **Camera move geometry lives in `cameraMoves.js` only.** Shot lists and the Timeline's Camera move dialog share it. An arc brings its own key handles, because two keys cut through the chord. Guards: unit `cameraMoves`, e2e `camera-move`.
- **A saved move is a Library file (`Camera moves/<name>.move.json`), read only through `readMove`.** It keeps the shot's own keys in its subject's measure; the file may come from anyone. Guards: unit `cameraMoveFile`, e2e `camera-my-moves`. (`cameraMoveFile.js`, `cameraMoveLibrary.js`)
- **Build `show_timeline` from `show` calls only.** Show's consent, pacing and Back then hold unchanged; its preview asks the camera kind through `showTool.gateShowKind` only when it looks through shots. (`timelineShow.js`)
- **Filming asks first in the person's tab.** `screenshot {mode: "photo", video}` films directly only on an agent page. Guard: e2e `agent-tour-110`. (`runtimeTools.js`: `takeVideoTool`)

## Rig
- **Write constraints only through `setConstraintsFor`, once per owner, in one history batch.** One undo step, no new message. Guards: `rigTools`, e2e `agent-rig`. (`rig/constraintEdit.js`, `rigToolsRun.js`)
- **Store a constraint for a node inside a rigged import on the root, with `bone` set to the node's name.** Inner uuids are each peer's own parse and do not travel. Targets and poles follow the same rule. (`animatedImports.js`: `hasAnimatedImport`)
- **Keep `settle()` bounded by a timer.** It waits for the runtime load plus 3 frames, capped at 400 ms, because frames stop in a hidden tab.
- **Expect helper bones in `skeleton.bones`.** A helper (`userData.tpHalf`) turns half as far as the bone beside it and does not say `isBone`, so lists of bones leave it out; code that reads skin indices counts its skin with the bone it follows. Guard: unit `halfLive`. (`rig/halfLive.js`, `rig/halfMark.js`)
- **Keep the two rig warnings.** A `set_pivot` point (`userData.origin`) on a joint is ignored by the solver (joints turn about each node's own origin, so build pivot groups), and an unevenly scaled ancestor shears the turn.
- **`rig {list}` is a read in the tab but not for a look-only connection.** The read scope is per tool, like `files` and `scene`. (`personToolNames.js`: `personToolReads`)

## Characters and poses
- **Keep character actions in `characterTools.js`, imported statically by `animateParts.js` only.** They then ride animate_parts' lazy chunk and add no build file. (`tpanim/characterTools.js`)
- **Keep the default `parts` action byte-unchanged.** An absent action means keys on named parts; existing callers depend on that output.
- **Refuse a plain move on a bone.** `update_objects` on a bone of an animated import would be a silent no-op (clips pose it every frame, its uuid is this tab's parse); the refusal names the character, the joint and the pose call. Guard: e2e `connector-characters-108`. (`tools.js`)
- **Write a pose from the character's own rest.** The retarget correction is then identity and an older peer binds it like any clip file. The frame is `restBasis` snapped with `snapAxisAligned`: x is its left, y up, z forward. Guard: `poseCore`. (`poseCore.js`, `humanoid/retarget.js`)
- **Call the clip maker through `fitCreature` only.** It works in its own frame. It picks wolf or cat; unsure = wolf. Unit `creature-fit`.
- **Hold a pose with two keys one frame apart.** A clip's length comes from its last key, and a length-0 clip cannot play.
- **Continue a pose only from a clip whose provenance tool is `pose`.** A motion clip of the same name is refused, not overwritten. (`poseCore.js`: `poseOfClip`)
- **Check a pose fully before any write.** An unknown joint or an unmapped humanoid refuses. A model of any size can be posed: every save carries it (over `MAX_SAVED_BYTES` with smaller textures, or whole). Then `saveClip`, one `setClipRefs`, play.
- **The `prefab` tool awaits `prefabRigsSettled()`.** The rig's `animimport` step then lands inside the call's batch. (`prefabs.js`)
- **In `setRuntimeClips`, keep the transport's clip when it is one of the root's clip refs.** Falling to `list[0]` brings a posed character back playing its applied clip. (`animatedImports.js`)

## Node channels and clips as keys
- **Key a node inside a model as `@<node name>/<channel>` on the root.** Bone uuids are per-peer parses, so per-bone keys reach no peer and survive no reload; the root's uuid does both. An older peer keeps the track and poses nothing. (`nodeChannel.js`)
- **Pose node channels as absolute values in the node's own frame.** Remember the base in `base.nodes`, restore it in `restoreBase`, and carry it in `rebaseIfMoved`. `clipToThreeClip` bakes them so a GLB export carries them. (`animationPreview.js`: `poseAt`)
- **Edit as keys is one `editSet`, or nothing.** A clip that did not bind fully is refused with the reason and nothing is written. Guards: `clipKeysCore`, `clipKeysPreview`, e2e `clip-keys-108`. (`clipEdit.js`: `editClipAsKeys`)
- **Open a clip on a model only through `openClipOn`.** Double-click, drops and the Preview buttons share it. A drop prefers a rig, then a model already playing clips, then the one selected model, so the floor does not become a parts model by accident. (`clipAssets.js`)

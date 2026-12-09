# ai-animation-tools: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Timeline, clips and keys by tool: one whole-document write per call
Files: `src/lib/ai/timelineTools.js:149` (`timelineTool`), `src/lib/ai/timelineRun.js:458` (`writeClip`), `src/lib/ai/timelineCore.js:319` (`mergePlain`), `src/lib/sequences.js:110` (`setSequence`), `src/lib/animationPreview.js:1245` (`editSet`)
- The connector family is `timeline {list, create, edit, keys, clips, play, clip_file, open}` over the fine tools `list_sequences` / `create_sequence` / `edit_sequence` / `list_clips` / `play_clip` / `key_object` / `edit_clip`.
- `ai/timelineTools.js` holds the schemas, `timelineRun.js` is lazy, `timelineCore.js` is pure.
- No new message: a call builds the whole next document in timelineCore and writes it once through the editor's own setter. Why: every call is one undo step that a 1.84 peer applies.
- Sequences are written with `setSequence(id, doc)`, never `createSequence`, which also switches the person's Timeline.
- Clips are written with `writeClip` over animationPreview's `editSet`: one `anim` entry plus one `animdata`. Old notes call it `animationPreview.writeClip`; the function is local to `timelineRun.js`.
- Clip files go through clipAssets and clipEdit. A new motion is always a new file; the original stays.
- Playing a sequence for everyone stays the game's job (autoplay, a Play Sequence node).
- Reads (`list_sequences`, `list_clips`) are in all four hand-kept read sets: agentCore, agentLogCore, viewerGate, tests/agent-eval/run.mjs.
- The listing keeps nested item, track and key shapes as text, not schema. Why: listing rule 1 lists every nested field name, and three copies cost more than the family may add.
- Suites: vitest `timelineCore`; e2e `connector-timeline` (two tabs).

## Eases, units and where keys start
Files: `src/lib/ai/timelineCore.js:1`, `src/lib/curveEdit.js:1` (presets)
- One ease vocabulary serves both keyframe systems: linear, smooth, ease-in/out/in-out, overshoot, anticipate, stepped, bounce.
- Timeline property keys use curveEdit presets. Authored keys use beziers, where stepped holds with an extra key and bounce inserts curveEdit's touch-downs.
- Tool rotations are degrees. `rotation` on a property track is the quaternion track Film writes.
- key_object position keys say where the object goes, and replay from where the object stands.
- A channel whose first key is after 0 s starts from the value now.

## show_timeline is the person's own screen
Files: `src/lib/ai/timelineShow.js:29` (`show_timeline` repeat), `src/lib/ai/showTool.js:1294` (`gateShowKind`)
- The person tool `show_timeline` lives in `timelineShow.js` and is made of `show` calls (panel, select, reveal). Why: show's consent, pacing and Back hold unchanged.
- Its local preview asks show's camera kind only when it looks through shots, via `showTool.gateShowKind` (additive).
- `show_timeline {stop, pause}` runs in the person's tab under the show's camera gate.

## A .tpanim file opens in a preview
Files: `src/components/editors/ClipFilePlayer.svelte:1`, `src/lib/filePreview.js:32` (`PREVIEW_KINDS`), `src/lib/tpanim/thumb.js:27` (`bodyLines`), `src/lib/tpanim/format.js:797` (`nodePositionsAt`)
- A `.tpanim` has a Preview face (`ClipFilePlayer.svelte`, filePreview kind `anim`).
- It plays on its own skeleton (thumb.js `bodyLines` plus format `nodePositionsAt`), so no model is needed, and it shows its facts.
- Trim, Split here and Loop it write new files beside the clip.
- A double-click on a clip with nothing selected opens it. With a selection it still plays on that character, and "Play on the selection" is that old double-click.

## Style sheets and shot lists
Files: `src/lib/ai/animStyleCore.js:14` (`STYLE_FORMAT`), `src/lib/ai/storyCore.js:375` (`story: true`), `src/lib/ai/timelineCore.js:319` (`mergePlain`), `src/components/editors/TimelineEditor.svelte:2028` (`#timeline-seq-style`), `src/components/editors/AnimationWindow.svelte:1972` (`#anim-clip-style`)
- `ai/animStyleCore.js` and `ai/storyCore.js` are both pure.
- The model writes two formats and the app checks them: `tp-anim-style` (every field optional, clamp and tell, unknown fields kept) and `tp-shot-list`.
- A worn sheet is data on `clip.style` / `doc.style`. The keys it makes are ordinary keys marked `made: 'style'`, and the keys as written stay in `style.plain`.
- Keep `mergePlain` on every key-writing path. Why: an older peer plays the same motion, and taking the style off restores exactly what was keyed.
- Taking a style off writes `style: null`. Why: setSequence merges patches, so leaving the key out keeps the old style.
- Shot-list tracks are `story: true` and the camera is `doc.story.camera`.
- `edit_sequence {shots}` replaces the story tracks only.
- Stand-ins and the camera come from `createOne` handed in (`timelineTool(name, args, {create})`). The lazy timelineRun chunk must not import tools.js.
- Person side: Timeline `#timeline-seq-style` and Animation `#anim-clip-style` (a Library .json, None means off) use the same tool path.
- Suite: e2e `agent-style-story`.

## Tours and filming
Files: `src/lib/agent/screenshot.js:153` (`suggest`), `src/lib/ai/timelineTools.js:56` (`tour`), `src/lib/ai/runtimeTools.js:444` (`takeVideoTool`), `src/lib/ai/runtimeTools.js:518` (480p default)
- `screenshot {suggest}` ranks viewpoints as data, with no picture.
- `create_sequence {tour}` makes held shots, glides, text beats and stop-n events.
- `take_photo {video}` films a sequence. An agent page films directly; the person's tab asks first.
- The default is 480p on an agent page.
- A long film answers progress, and the same call resumes it.
- A caption with no sound is a title.
- Suite: e2e `agent-tour-110`.

## Rig motion by tool
Files: `src/lib/ai/rigTools.js:23` (`RIG_RECIPES`), `src/lib/ai/rigToolsRun.js:461` (`settle`), `src/lib/rig/constraintEdit.js:51` (`setConstraintsFor`), `src/lib/animatedImports.js:505` (`hasAnimatedImport`), `src/lib/ai/personToolNames.js:39` (`personToolReads`)
- `rig` is `ai/rigTools.js` (boot-light: names, schema, help and `RIG_RECIPES`) plus `ai/rigToolsRun.js` (lazy).
- Every write goes through `rig/constraintEdit` `setConstraintsFor`, once per owner, inside one history batch: one undo step, no new message, no new history kind.
- Where a constraint lives: a node inside a rigged import (`hasAnimatedImport` root) is stored on the root with `bone` set to its name. Why: inner uuids are per-peer parses. Anything else is stored on itself. Targets and poles follow the same rule.
- `set` is all or nothing and answers each entry's status after `settle()`: runtime load plus 3 rAF, bounded at 400 ms. Why: rAF stops in a hidden tab.
- Warning to keep: a `set_pivot` point (`userData.origin`) on a joint is ignored by the solver. Joints turn about each node's own origin, so build them as pivot groups (`edit_shape pivot_group`).
- Warning to keep: an unevenly scaled ancestor shears the turn.
- `personToolReads`: `rig {list}` is a read in the tab. The Worker's read scope is per tool, so a look-only connection cannot list constraints, like `files` / `scene`.
- The agent log line is 'rigged X, Y +1 (look at, limit)'. Old notes place it in `agentLogCore`; it is built in `src/lib/agentLogSummary.js`.
- Connector: rig is a standalone tool (`CONNECTOR_STANDALONE`, `TOOL_ANNOTATIONS`).
- Suites: vitest `rigTools`, e2e `agent-rig`.

## Character actions on animate_parts: where they live
Files: `src/lib/tpanim/animateParts.js:29` (action dispatch), `src/lib/tpanim/characterTools.js:377` (`CHARACTER_ACTIONS`), `src/lib/ai/personToolNames.js:39` (`personToolReads`), `src/lib/ai/tools.js:921` (bone move refusal)
- The character actions of `animate_parts` (pose, joints, apply, locomotion, clip) live in `tpanim/characterTools.js`, statically imported by animateParts.js only, so they run in animate_parts' own lazy chunk and add no new chunk file.
- An absent action means `parts`: the 57 keys-on-named-parts keys, which must stay byte-unchanged.
- The character actions add no new message and no new history kind.
- `joints` is a read (`personToolReads`): it answers the mapped joints and whether the rest is a T-pose or an A-pose.
- `apply {object, from + clip | clip}` is `humanoidRig.applyClipTo`, the Apply clip dialog's call. Without `from` it takes a clip file or a Motion pack clip by name.
- `locomotion` is `locomotionFor(uuid)`: the Animation states window's preset lives in characterTools.js (the window imports it from animateParts.js) and is one undo step (one batch).
- A plain move on a bone (`update_objects` position / rotation / ... on a bone, or on an armature holding bones of an animated import) refuses and names the character, the humanoid joint and the pose call. Why: it would be a silent no-op, the clips pose the bone every frame and its uuid is this tab's own parse.
- Suites: vitest `poseCore`; e2e `connector-characters-108` (two tabs plus OLD_APP_URL, drawing paused).

## pose: a one-key humanoid clip written from the character's own rest
Files: `src/lib/tpanim/poseCore.js:173` (`poseOfClip`), `src/lib/tpanim/characterTools.js:104` (`poseCharacter`), `src/lib/humanoid/retarget.js:194` (`snapAxisAligned`), `src/lib/animatedImports.js:1512` (`MAX_SAVED_BYTES`), `src/lib/tpanim/clipEdit.js:47` (`saveClip`)
- `pose {object, joints, clip?, reset?}`: `tpanim/poseCore.js` (pure) writes a one-key humanoid `.tpanim` from the character's own rest (VRM normalized bones, offsets from its rest positions, rest rotations identity). Why: on that character the retarget's rest and facing correction is then exactly identity, and an older peer (1.84) binds it like any clip file.
- The character's frame is retarget.js `restBasis` snapped to the axes with `snapAxisAligned` (exported): x is its left, y is up, z is forward.
- A direction word (up / down / forward / back / left / right / out / in, two at once allowed) swings the joint's bone (the bone to the next mapped joint; head / neck / spine / hips aim their front) from where its parent carries it.
- `[x, y, z]` degrees turn the joint about those axes: x bends forward, y turns to its left, z leans right. Hips also take {move} in metres.
- Joint names accepted: VRM bone names in any case, spoken words ("left elbow", "r_knee", "pelvis"), and the rig's own node names.
- Two keys hold the value one frame apart. Why: decode takes a clip's length from its last key, and a length-0 clip cannot play on any build (three's loop divides by the length).
- A pose call with the same clip name starts from the earlier pose (`poseOfClip`), but only when that clip's provenance tool is `pose`; a motion clip of that name is refused.
- A pose is all or nothing, checked before any write: an unknown joint, an unmapped humanoid, or a model over `MAX_SAVED_BYTES` (12 MB, exported) refuses. Why for the size: the pose would not come back after a reload. A pack piece saves by reference and is exempt.
- After the checks the write is `clipEdit.saveClip`, then one `setClipRefs`, then play.
- The answer says in words where each named joint now points and lists the `rig` limits on those joints.

## Character prefab: the rig comes back from the original file
Files: `src/lib/prefabs.js:321` (`rigOf`), `src/lib/prefabs.js:354` (`placeRig`), `src/lib/prefabs.js:345` (`prefabRigsSettled`), `src/lib/animatedImports.js:1596` (`animatedImportEntry`), `src/lib/animatedImports.js:107` (`setRuntimeClips`)
- A prefab of one rigged character (savePrefab, Save as > prefab, Update from selection) also keeps `rig {hash, kind, data}` (`prefabs.js` `rigOf` / `placeRig`): the original file in the Library by content hash, as an import does, plus `animatedImportEntry(root)`, the root's save entry without bytes (clip refs, character config, states graph, its rows including constraints, the clip it plays).
- Placing lands the still snapshot locally first (drop at the cursor, VR gets its object back), then parses the file at the same uuid and pose, records one `animimport` step and sends the ordinary `objectfile`, so an older peer (1.84) shows the character.
- The `prefab` tool awaits `prefabRigsSettled()` so that step lands inside the call's batch.
- When the file is missing, the still copy is sent and recorded as a plain prefab, and a toast says so.
- A multi-selection prefab holding a rig keeps the still-copy behaviour (a later card).
- Restore order: `setRuntimeClips` runs when a restore rebuilds the applied clips before a clip asset's bytes bind. A clip the transport names that is one of the root's clip refs must keep the transport and not fall to `list[0]`. Why: otherwise a posed character comes back playing its applied clip.

## Node channels: keys on a model's root that pose a node inside it
Files: `src/lib/nodeChannel.js:13` (`nodeChannel`), `src/lib/animationPreview.js:551` (`PropertyBinding.findNode`), `src/lib/animationPreview.js:1020` (`poseAt`), `src/lib/animationPreview.js:1837` (`clipToThreeClip`), `src/lib/animationPreview.js:192` (`normalizeClip`)
- An authored track `@<node name>/<channel>` on a model's root poses the node of that name inside it (`nodeChannel.js`, a pure leaf). Why: a rig's bone uuids are this peer's own parse (the `rig` tool's rule), so per-bone keys would neither reach a peer nor survive a reload; the root's uuid does both.
- Node channels add no new message and no new history kind.
- animationPreview finds the node the way the mixer does (three's `PropertyBinding.findNode`, cached per root object) and poses it in `poseAt` as an absolute value in the node's own frame, with no relative replay.
- The node's base is remembered in `base.nodes` the first time and put back in `restoreBase`; `rebaseIfMoved` carries `nodes` over.
- A node channel is labelled "<node> Rotation X".
- `clipToThreeClip` bakes node channels onto `<node>.quaternion/.position/.scale`, so a GLB export carries them too; `nodesOnly` skips the root's own channels.
- An older peer keeps the track (any channel string survives normalizeClip) and poses nothing from it.
- `normalizeClip` carries an optional `source {hash, name}`: the file the keys came from.

## A clip file opens as keys: Edit as keys and Save as clip file
Files: `src/lib/tpanim/clipEdit.js:305` (`editClipAsKeys`), `src/lib/tpanim/clipKeysCore.js:168` (`clipToKeyTracks`), `src/lib/animatedImports.js:282` (`threeClipOf`), `src/lib/tpanim/clipEdit.js:396` (`saveKeysAsClip`), `src/components/editors/ClipToolsPanel.svelte:170` (`#clip-edit-keys`)
- A `.tpanim` clip must be openable as keys. Edit as keys is `clipEdit.editClipAsKeys` (ClipToolsPanel `#clip-edit-keys`).
- The source is the three clip the model's mixer plays for that name (`threeClipOf`): a clip file already retargeted / fitted / In place, or an embedded or applied clip.
- `clipKeysCore.clipToKeyTracks` samples on the track's keys plus a 30 fps grid, writes Euler per node in the node's own order, and keeps the angles continuous across 2-pi wraps and the gimbal by picking the nearer of the two equivalent triples.
- Keys are reduced with Ramer-Douglas-Peucker on the linear segments the keys play, within 0.5 degrees / 1 mm per axis, with position measured in world units. A node that never leaves rest writes nothing.
- The result is one `editSet` (one `anim` entry, one `animdata`), with the clip named after the file. The imported clip stops, and the keys play if it was playing.
- The window says how many keys came out (`#clip-keys-said`).
- A clip that did not bind, or binds only in part, is refused with the reason and nothing is written (`#clip-keys-why`). When its bones map onto the humanoid set and the model is a mapped humanoid, the line offers Retarget: a new humanoid copy of the file, the ref swapped, one step.
- Save as clip file (`saveKeysAsClip`, AnimationWindow `#keys-to-clip`): bake, then `tpFromThreeClip`, then humanoid when the rig maps, then a new `<source> (edited).tpanim` beside the source (never over it) plus one `setClipRefs`.
- Tool: `animate_parts {action: "clip", object, clip}` is a read (personToolReads): the clip's length and, per node, the keyed properties and key counts.
- Suites: vitest `clipKeysCore`, `clipKeysPreview`; e2e `clip-keys-108` (two tabs; folded and unfolded phone pages).

## Opening a clip on a model
Files: `src/lib/tpanim/clipAssets.js:225` (`openClipOn`), `src/lib/tpanim/clipAssets.js:245` (`CLIP_NEEDS_TARGET`), `src/stores/appStore.js:52` (`animationRevealClips`)
- All ways of opening go through `clipAssets.openClipOn`: the Explorer double-click with a selection, a drop on a model, a drop on empty space with one model selected, and the Preview window's Play on the selection / Edit as keys.
- Each of them assigns the clip, selects the model and brings the Animation window forward with the clip chosen and its clip pane shown.
- The clip pane is shown through `appStore.animationRevealClips` (a timestamp): the phone's Channels pane, or a touch window's arrow-handled side pane, opens for this session without rewriting the person's own choice.
- A drop takes, in order: a rig under it, else a model already playing clips, else the one selected model, else what is under it. Why: empty space is usually the floor, which must not become a parts model by accident.
- With nothing to apply to, `CLIP_NEEDS_TARGET` is said. A double-click with nothing selected still opens the Preview window, which says it.

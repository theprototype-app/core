# src/lib/vr: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## vrControls is a facade over concern files
Files: `src/lib/vr/vrControls.js:3`, `src/lib/vr/state.js:5` (`S`), `src/lib/vr/radial.js:152` (`executeVRMenuAction`)
- The code lives in `src/lib/vr/<concern>.js`: core, pointer, panels, hooks, locomotion, haptics, input, grip, tools, radial, frame, modes. `vrControls.js` re-exports exactly the 147 names it always exported, so importers never change.
- New VR code goes in its concern's file, not in the facade.
- A module-level `let` written from two concern files lives in `vr/state.js` as `S.<name>`. Why: an ES module binding is only assignable in its own file.
- Concerns cover locomotion/teleport math, world pan, rigid grip grab, haptics, panel raycasts and the `executeVRMenuAction` dispatcher (namespaces `panel:` / `props:` / `prefabs:` / `chat:` / `kbd:` / `face:`).
- The evaluation-order list names faceEdit's dependencies, not faceEdit (see src/lib/guidance/boot-diet.md, "faceEdit is a lazy chunk").

## Generic module-VR hook registries
Files: `src/lib/vr/hooks.js:12` (`registerNavSuppressor`), `src/lib/vr/hooks.js:155` (`registerGripDropHook`), `src/lib/vr/hooks.js:165` (`registerVRFrameHook`)
- vrControls carries only generic hook registries for feature modules. Reuse them for future VR feature modules instead of hardwiring vrControls (spline editing and the sleeve both do).
- `registerNavSuppressor`; `registerPanelGroupProvider` (beam/reticle family); `registerVRTriggerHooks` (start/end/swallow, dispatched from Scene's select/selectstart/selectend); `registerGripDropHook` (may consume a grab release; the hook restores the pose, vrControls still releases the physics hold); `registerVRFrameHook`.

## VR panels and widgets
Files: `src/lib/vr/vrWindowPoses.js:115` (`applyWindowPose`), `src/lib/vr/vrKeyboard.js:82` (`openVRKeyboard`), `src/lib/vr/vrRadialMenu.js`, `src/lib/vr/vrPalette.js`
- `vrRadialMenu`: sector math, entry registry, ring nav stack, controller-anchored pose.
- `vrWindowPoses`: grip-hold window grab with anchor-relative persisted offsets. Every VR follower panel poses through `applyWindowPose(group, id, anchor)`.
- `vrPalette`: sRGB hue/sat disc math.
- `vrKeyboard`: native key grid, one-shot shift buffer, `openVRKeyboard({initial, onCommit})` targets; reused by rename and chat.

## VR sleeve
Files: `src/lib/vr/vrSleeve.js:74` (`vrsleeve-slots-v1`), `src/modules/vrsleeve/module.js`
- A forearm strip of ghost mini-primitives on the sleeve hand: left, mirrored to right when `vrMenuHand==='left'`.
- Trigger-drag a ghost into a held preview (rigid-follow, stick-Y scales 0.2-5); release creates at the preview pose with the grip-drop snap rules as one `aibatch` undo.
- Custom slots: grip-drop an object onto the strip -> prefab snapshot in idb `vrsleeve-slots-v1` (local, cap 8, remove chips). Spawn = replicated `instantiatePrefab`.
- Gate: `vrSleeveEnabled` (Settings > VR + the `settings:sleeve` panel row), default off.
- It is packaged as the `vrsleeve` core module and uses only the generic hook registries above.

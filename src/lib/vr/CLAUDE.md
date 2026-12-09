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

## Read WebXR hand joints from threlte's `useHand`, by handedness
Files: `src/components/Scene.svelte:329`
- Use `useHand('left'/'right')` (`.current?.hand.joints[name]`, the XRHand space it renders). Raw `renderer.xr.getHand(SLOT).joints` by slot index is unreliable: the tracked hand is not necessarily at that slot.
- VR presence broadcasts joints wrist-local (rig-independent) + the wrist in the content frame; peers branch on `joints.length` (spheres vs the controller box).

## @threlte/xr is patched by a Vite transform, never in node_modules
Files: `vite.config.ts:70` (`guardThrelteXr`), `vite.config.ts:337` (`optimizeDeps`), `src/components/Outline.svelte:542`
- `@threlte/xr` 1.0.0-next.15 crashes on session end and inputsourceschange: `setup{Controllers,Hands}.js` read `data.handedness` and index `stores[handedness]` unguarded (the `dispatch` helper plus the connect and disconnect store writes, four sites). A Cardboard or gaze handedness is not in `{left,right,none}` and the session-end disconnect has `event.data === undefined`: `Cannot read properties of undefined` aborts the teardown (dark-blue viewport, re-entry locked).
- The fix is the `guardThrelteXr` Vite transform plugin in vite.config.ts (`?.` on all four, dev and build). Do not patch node_modules. Why: Vite caches the transformed module; only a vite.config change forces the restart.
- It needs `optimizeDeps.exclude:['@threlte/xr']`. Why: the transform hook does not reach an esbuild pre-bundle.
- Outline.svelte renders everything through the EffectComposer (autoRender off), whose passes target canvas-sized buffers, not the XR framebuffer. In WebXR it calls `renderer.render(scene, camera.current)` directly.

## Reference-space offset is minus the viewer displacement
Files: `src/lib/vr/panels.js:114`
- The `getOffsetReferenceSpace` offset = -(viewer displacement). Snap-turn, teleport and world-pan math build on it.

## Resolve a VR controller by handedness, never by index
Files: `src/lib/vr/core.js:26` (`controllerIndexFor`), `src/lib/vr/core.js:126` (`axesForSlot`), `src/lib/vr/input.js:98` (`onInputSourcesChange`)
- Use `controllerIndexFor` (reads `controller.userData.handedness`, stamped on each `connected` event), never the raw `session.inputSources` index. Why: the mapping flips between hands and controllers (radial on the wrong hand), and `getController(i)` slot order diverges from `inputSources` order after a swap (slot0 in:right stamp:left).
- Pose, ray and grabs resolve the slot by handedness; buttons and axes read the acting inputSource (`axesForSlot`). The squeeze loop, all follower panels, fly-aim and the peer-hand broadcast route through it. The trigger path uses `event.target` and is safe.
- The reorder drops in-progress grabs (`onInputSourcesChange`).

## VR presence is broadcast in the content frame
Files: `src/lib/vr/core.js:104` (`worldToContentPose`), `src/components/play/Player.svelte:93` (`peerFrame`)
- Presence goes out worldRig-local (`worldToContentPose`) and peer avatars render through the viewer's rig (`peerFrame` mirrors worldRig). Why: a two-grip world-grab bends worldRig, not the camera.
- No-op when the rig is unbent (desktop and normal VR byte-unchanged). Change detection runs in the content frame too (a grab leaves `camera.position` untouched). Reposition only, no scale on the wire.

## VR face-adjust clamps are per operation
Files: `src/lib/faceEdit.js:6671` (`createFaceFromVerts`), `src/lib/vr/tools.js:221` (`vrstretch-`)
- Inset clamps to `[0.02,0.9]`; extrude and move keep the signed range. Why: a signed `[-5,5]` let an inset collapse to about 0, so the confirm looked like a cancel.
- A VR-created face winds toward `viewerPos` (`createFaceFromVerts`), else it faces away.
- VR Stretch is per-axis infinite sliders in the Edit, Stretch menu (grab a `vrstretch-<axis>` handle; horizontal controller motion scales that axis), not a spatial gesture.

## Postprocessing composers do not render in WebXR
Files: `src/components/Outline.svelte:542`
- VR indicators are scene-root shell or wireframe meshes that copy the selection's world transform per frame, never children of the object. Why: children leak into GLTF sync.

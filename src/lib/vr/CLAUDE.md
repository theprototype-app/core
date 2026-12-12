# VR: rules

VR controls, panels, hooks and the sleeve. Rules for games in a headset load from `.claude/rules/games-in-vr.md`.

## Structure
- **Put new VR code in its concern file, not in `vrControls.js`.** `vrControls.js` is a facade that re-exports the names importers already use; keep that list stable. (`vr/<concern>.js`: core, pointer, panels, hooks, locomotion, haptics, input, grip, tools, radial, frame, modes)
- **A module-level `let` written from two concern files lives in `state.js` as `S.<name>`.** An ES module binding is only assignable in its own file. (`state.js`: `S`)
- **Keep faceEdit out of the facade's evaluation-order import list.** faceEdit is a lazy chunk; the list names only its dependencies. (`vrControls.js`)
- **VR feature modules use the generic hook registries, never edits to vrControls.** `registerNavSuppressor`, `registerPanelGroupProvider`, `registerVRTriggerHooks`, `registerGripDropHook` (it may consume a grab release and restores the pose; vrControls still releases the physics hold) and `registerVRFrameHook`. The sleeve and spline editing use only these. (`hooks.js`)
- **Pose every VR follower panel through `applyWindowPose(group, id, anchor)`.** It applies the person's persisted grab offset. (`vrWindowPoses.js`)

## Controllers and hands
- **Resolve a controller by handedness, never by index.** Use `controllerIndexFor` (it reads `controller.userData.handedness`, stamped on each `connected` event): the `session.inputSources` order flips between hands and diverges from `getController(i)` slot order after a swap. Pose, ray and grabs use the slot; buttons and axes read the acting inputSource through `axesForSlot`. (`core.js`)
- **Drop in-progress grabs when input sources reorder.** (`input.js`: `onInputSourcesChange`)
- **Read hand joints from threlte's `useHand('left' | 'right')`, not `renderer.xr.getHand(slot)`.** The tracked hand is not necessarily at that slot. (`src/components/Scene.svelte`)

## Frames and presence
- **The `getOffsetReferenceSpace` offset is minus the viewer displacement.** Snap-turn, teleport and world-pan math build on that sign. (`panels.js`)
- **Broadcast VR presence in the content frame.** Presence goes out worldRig-local (`worldToContentPose`) and peer avatars render through the viewer's rig (`peerFrame`), because a two-grip world grab bends worldRig, not the camera. Run change detection in the content frame too, and put no scale on the wire. (`core.js`; `src/components/play/Player.svelte`)
- **Send hand joints wrist-local plus the wrist in the content frame.** Peers branch on `joints.length` (spheres or the controller box).

## Rendering
- **Postprocessing composers do not render in WebXR.** Their passes target canvas-sized buffers, not the XR framebuffer, so in a session `Outline.svelte` calls `renderer.render` directly.
- **Draw VR indicators as scene-root shell or wireframe meshes that copy the selection's world transform each frame.** Children of the object leak into GLTF sync.
- **Patch `@threlte/xr` with the `guardThrelteXr` Vite transform, never in node_modules.** Its controller and hand setup reads `data.handedness` unguarded and throws on session end (no event data) or a gaze input, which aborts the teardown. Vite caches the transformed module, and the transform needs `optimizeDeps.exclude: ['@threlte/xr']` because it does not reach an esbuild pre-bundle. (`vite.config.ts`)

## Mesh editing in VR
- **Clamp VR face-adjust per operation.** Inset clamps to `[0.02, 0.9]`; extrude and move keep the signed range. A signed range lets an inset collapse to zero, so the confirm looks like a cancel. (`tools.js`)
- **Wind a VR-created face toward `viewerPos`.** Otherwise it faces away. (`src/lib/faceEdit.js`: `createFaceFromVerts`)

# VR checks: rules

Eye pictures, fake XR and controller recipes for `vr-*` suites. On-device feel and frame rate stay a manual headset check.

## Eye pictures (`tests/e2e/vrEyes.cjs`)

`vrEyes.cjs` renders the two headset eyes off screen the way three's WebXRManager does (eye cameras at plus and minus half the IPD, left eye on layer 1, right eye on layer 2, an sRGB XR target) with a plain `renderer.render(scene, eye)`, so every `onBeforeRender` seam runs with the eye camera. Use it with `fakeXR.install`.

- **`eyes.shoot(page, { size })` returns `{ left, right, pair }` PNG buffers; `eyes.save(page, prefix)` writes them.** Look at the pictures.
- **`eyes.visibility(page, nameOrUuidOrType)` answers "which eye sees it" and "is it occluded".** Per eye `{ visiblePx, footprintPx, fraction }`: 1 is fully visible, 0 is occluded or not drawn by that eye (`vr-eye-shots`).
- **The head is `globalCamera` unless you pass `{ head: { position, yaw, pitch } }`.**
- **The eye target is not multisampled.** An MSAA target reads back as all zeros.
- **`node scripts/eye-shots.cjs <scene.tpscene> [--mode play|interact|edit] [--views <level>]`** takes eye pairs of any scene file.

## Fake and emulated XR

- **`fakeXR.cjs` never presents; `iwer.cjs` does.** For the app's own session path use `h.setupPage(browser, 'A', { init: iwer.initScript() })` then `iwer.enter(page)` (`vr-iwer`).
- **Follower panels mount but do not pose while `renderer.xr.isPresenting` is false.** They sit at the origin: set the panel's open store, wait a tick, traverse its group (`vrControls.vrEditGroup`, `vrSettingsGroup`) for the named control meshes, and drive actions with `vrControls.executeVRMenuAction(...)`, not controller rays.
- **Controllers resolve by handedness, not slot.** Fake a swap by setting `getController(0/1).userData.handedness` and assert `controllerIndexFor` follows the hand.
- **Read hand joints by handedness.** Use threlte's `useHand('left' | 'right')`, not `renderer.xr.getHand(slot).joints`. For cross-peer hands send a real `{ type: 'vrhands', ... }` message from one page and assert the other renders the `<peerId>-hand-<side>` group (`vr-peer-hands-net`).

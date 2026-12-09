# input: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## SDK input runtime
Files: `src/lib/inputRuntime.js:18`
- `inputRuntime` is store-only SDK input: key codes plus VR axes published by vrControls.
- Claims `'keys'` / `'locomotion'` gate PointerLockControls, editorNavigation and the VR stick.
- Module bindings are listed in Settings.

## Trackpad navigation
Files: `src/lib/trackpadNav.js:101`
- A window-capture wheel handler: two-finger trackpad swipes pan via cloned-vector OrbitControls math, with a stateful 250 ms gesture window. Why: fast flicks stay pans.
- Pinch / ctrl-wheel page-zoom guards: iOS `gesturestart` plus body `touch-action: pan-x pan-y`. The canvas must get `touch-action: none`. Why: otherwise Chromium axis-latches pans.
- Settings (all local prefs): mode auto / on / off, reverse pan, pan enable, pinch-zoom enable.

## Custom hand models
Files: `src/lib/handModels.js:11`
- A custom hand GLB is identity: its hash rides the `handmodel` message and the handshake, the bytes come by assetShare pull, and it renders rigid at the wrist.

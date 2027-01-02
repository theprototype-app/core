---
paths:
  - "src/lib/inputRuntime.js"
  - "src/lib/trackpadNav.js"
  - "src/lib/keyboardNav.js"
  - "src/lib/keyOf.js"
  - "src/lib/editorNavigation.js"
  - "src/lib/handModels.js"
  - "src/lib/possess.js"
  - "src/components/play/PointerLockControls.svelte"
  - "src/components/ContextMenu.svelte"
---
# Input: rules

Keyboard, pointer, trackpad and pointer-lock traps.

## Keyboard
- **Guard a movement keydown on ctrl, meta and alt; leave the keyup unguarded.** A modified press is a command (Alt+E toggled a panel and flew the camera). A guarded keyup strands a key held when the modifier arrives mid-hold. (`editorNavigation.js`)
- **Match digit shortcuts on `event.code`.** `event.key` changes with Shift (Shift+1 reads "!"). (`keyOf.js`)
- **A pill row is one Tab stop: `use:roving`; arrows move and never press.** A pill press reapplies and replicates. (`keyboardNav.js`: `roving`, `SEG_ROW`; unit `keyboardNav`)
- **A panel or window root takes `use:escapeReverts`; a field with its own Escape says so with `data-own-escape`.** escapeReverts runs before the field's own handler. Modal dialogs do not take it: their Escape closes and discards.
- **Module input goes through `inputRuntime` claims.** `'keys'` and `'locomotion'` gate PointerLockControls, editorNavigation and the VR stick; a module reading keys beside it fights them.

## Pointer and menus
- **Block the native `contextmenu` on the menu, not the right-clicked surface.** The event fires after mouseup, when the portaled menu is already under the cursor and is the target. (`ContextMenu.svelte`)
- **Decide click versus drag on pointerup, never in `contextmenu`.** Chromium fires `contextmenu` on the press, so travel there is always zero.
- **A long-press menu's backdrop closes only after its own `pointerdown`.** The finger is still down when the menu appears, so its lift would close it. Synthetic e2e events never produce that lift: dispatch the backdrop's click. (`backdropPressed`)
- **Guard a row's select handler with `closest('button, input, a, label')`.** Else every button in the row also changes the selection, and one that closes the surface does it on the way out.

## Pointer lock
- **A `pointerlockchange` listener ignores locks it does not own.** The document handler fires for any lock: a module possess with mouse look yanked `$isLocked` and the camera. (`PointerLockControls.svelte`: `held`)
- **Possess locks `<body>`, never the canvas.** The canvas lock belongs to the player camera, and an offscreen div throws `WrongDocumentError`. Without user activation it degrades with a toast. (`possess.js`)

## Trackpad
- **The canvas gets `touch-action: none`, outside the body's `pan-x pan-y` guard.** Chromium axis-latches two-finger pans over pan-x/pan-y regions. (`trackpadNav.js`)
- **Keep the stateful gesture window in the wheel handler.** Without it a fast flick stops reading as a pan.

## Hands
- **A custom hand model is identity: send its hash, never the bytes.** The hash rides `handmodel` and the handshake; bytes come by assetShare pull. (`handModels.js`)

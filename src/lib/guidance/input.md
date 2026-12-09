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

## Keyboard path: roving rows and Escape reverts
Files: `src/lib/keyboardNav.js:207` (`roving`), `src/lib/keyboardNav.js:321` (`SEG_ROW`), `src/lib/keyboardNav.js:345` (`escapeReverts`), `src/lib/keyboardNav.js:410` (`colorAreaKeys`), `src/styles/focus.css`, `src/lib/ColorWrapper.svelte`
- A pill row is one Tab stop: `use:roving={{ item, axis: 'both', wrap: true, selected }}` (keyboardNav.js). A `tp-seg` row is `use:roving={SEG_ROW}`.
- Arrows move and never press. Why: a pill press reapplies and replicates.
- roving's stop follows the pressed pill until the keyboard has been in the row, and re-applies when a row that mounted hidden is shown (ResizeObserver).
- A panel or window root takes `use:escapeReverts`: Escape in a plain text field reverts to its text at focus and blurs before `change` fires.
- escapeReverts runs before a field's own (delegated) key handler, so a field with an Escape of its own says so with `data-own-escape` (or the action's `skip`). DragRow keeps its own Esc; the code editor is never touched; modal dialogs do not take it (their Escape closes and discards).
- The typing-field ring rule is `.tp-ui`-wide (focus.css). `colorAreaKeys` on ColorWrapper makes the picker's 2D area one stop.

## A movement keydown guard must include Alt
Files: `src/lib/editorNavigation.js:73` (keydown guard), `src/lib/editorNavigation.js:25` (`KEYS`)
- Guard movement keydown on ctrl, meta and alt: a modified press is a command, never movement. Why: `KEYS` is w,a,s,d,q,e, so Alt+E toggled a panel and flew the camera.
- Leave the keyup unguarded. Why: guarding it strands a key held when the modifier arrives mid-hold.

## A click on a button is not a click on the row
Files: `src/components/menu/SessionsManager.svelte:115` (row guard)
- Guard a row's select handler with `closest('button, input, a, label')`, as the Explorer cards do. Why: else every button in the row also changes the selection, and one that closes the surface (Load) does it on the way out.

## Block the native `contextmenu` on the menu, not the right-clicked surface
Files: `src/components/ContextMenu.svelte:505`
- Why: `contextmenu` is dispatched after mouseup, when the portaled ContextMenu is already under the cursor and is the target. One blocker on the menu covers every menu; submenus bubble to it.
- Diagnose with a window-level listener recording `{target, defaultPrevented}` on real right-clicks.

## A `pointerlockchange` listener must ignore locks it does not own
Files: `src/components/play/PointerLockControls.svelte:598` (`held`), `src/lib/possess.js:158`
- PointerLockControls tracks a `held` flag. Why: the document handler fires for any lock, so a module possess with `mouseLook` yanked `$isLocked` and the camera.
- Possess locks `<body>`, never the canvas; an offscreen div gets `WrongDocumentError`. Without user activation (devtools console) it degrades with a toast.

## Digit shortcuts use `event.code`
Files: `src/lib/shortcuts.js`
- `event.code` (`Digit1`), because `event.key` breaks with Shift.

## A long-press menu needs a press-and-click backdrop
Files: `src/components/ContextMenu.svelte:157` (`backdropPressed`)
- The backdrop closes only after its own `pointerdown` (`backdropPressed`). Why: the finger is still down when the menu appears, so the lift would close it.
- Synthetic e2e events never produce that lift: dispatch the backdrop's click explicitly.

## Chromium fires contextmenu on the press
Files: none (general rule)
- A travel check in `contextmenu` is always zero: decide click versus drag on pointerup (the pane menu does).

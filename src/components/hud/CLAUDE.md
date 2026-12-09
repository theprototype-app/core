# src/components/hud: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## HudLayer mounting, z-order and input
Files: `src/components/hud/HudLayer.svelte:6` (`--z-hud`), `src/lib/inputRuntime.js:92` (`claimInput`)
- `HudLayer.svelte` mounts at the App root beside `<DungeonMinimap />` and outside the `{#if !$isLocked}` block. Why: a HUD that dies when you press play is no HUD.
- It sits at `--z-hud` with no new tier: it beats the camera PiP and loses to modal / toast / menu. Why: an approval toast must cover a game HUD.
- While authoring, the layer drops to z 38 so it cannot cover windows.
- The layer is `pointer-events: none` except buttons.
- It is not rendered in VR (DOM is invisible in a headset).
- Keyboard menus claim through `inputRuntime.claimInput('keys')` so PointerLockControls and editorNavigation stand down. This is safe: the claim only gates a per-frame movement task, not the `onKeyDown` that owns Escape. The HUD never consumes Escape itself.
- HudLayer is the one writer of `playPointerFree` (true while any visible screen has `input: 'menu'` during play). See src/lib/guidance/game.md, "Menu input mode during play".
- D-pad and A drive the HUD focus ring through the onInput channel.
- Document, sync and kind rules live in src/lib/guidance/hud.md.

## HudElement: one renderer for layer and artboard
Files: `src/components/hud/HudElement.svelte`
- `HudElement.svelte` is the one renderer shared by the layer and the editor artboard. Keep the artboard real DOM, not a 2D canvas. Why: a HUD element is a DOM box, and a canvas re-implementation would drift from the runtime look.

## HudElementPicker: choosing an element reference
Files: `src/components/hud/HudElementPicker.svelte`, `src/lib/hudDocs.js:575` (`hudPickArm`)
- The picker shows the resolved name (label + kind) with the screen beside it, a chevron opening the shared `ContextMenu` grouped by screen with `revealFilter` and a remembered height, an X to clear, an amber unresolved state for an id on no screen, and an eyedropper.
- A typed id this editor cannot enumerate must still work (the old `<input list>` + `<datalist>` virtue). Why: a node authored in the scene graph, or naming an element of another doc, still has to run.
- Picking a reference is not editing a layout: the armed click changes no selection and moves nothing.
- Escape cancels the pick before it cancels anything else (the mesh editor's pending-cut order).
- Also here: `HudPalette.svelte` (renders from `hudKinds`), `HudActionsSection.svelte` (a view on the graph, see src/lib/guidance/hud.md, "HUD actions").

## A HUD text box is a flex row, so `text-align` alone never centres a single line
Files: `src/components/hud/HudElement.svelte:400`
- The row takes `justify-content` from the same `align` (text/timer; guarded in game-towers). Why: the anonymous text item shrinks to its words and sits flush left whatever `align` says.

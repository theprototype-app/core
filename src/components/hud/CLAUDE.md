# HUD components: rules

The play HUD layer, its element renderer and the HUD editor parts. Document, sync and kind rules load from `.claude/rules/hud.md`.

## HudLayer
- **Mount `HudLayer.svelte` at the App root, outside the `{#if !$isLocked}` block.** A HUD that dies when play starts is no HUD. (`src/App.svelte`)
- **Add no z tier for the HUD.** It sits at `--z-hud`: above the camera PiP, below modal, toast and menu, so an approval toast covers a game HUD. While authoring it drops under the windows so it cannot cover them. (`HudLayer.svelte`: `--z-hud`)
- **Keep the layer `pointer-events: none` except interactive kinds, and do not render it in VR.** DOM is invisible in a headset.
- **Claim keys with `inputRuntime.claimInput('keys')` and never consume Escape.** The claim only gates the per-frame movement tasks; the play controls' `onKeyDown` still owns Escape. (`src/lib/inputRuntime.js`: `claimInput`)
- **A button press or W A S D gives the walking keys back to the player, the button may stay up.** Another screen, Tab under a lock, or the d-pad takes the ring back; a screen with `input: 'menu'` keeps it. (`src/lib/play/hudKeys.js`)
- **HudLayer is the one writer of `playPointerFree`.** It is true while a visible screen has `input: 'menu'` during play.

## Elements and the picker
- **Render every HUD element through `HudElement.svelte`, in the layer and on the editor artboard.** Keep the artboard real DOM: a canvas copy would drift from the runtime look.
- **Set `justify-content` together with `text-align` on a text or timer box.** The box is a flex row, so the anonymous text item shrinks to its words and sits left whatever `align` says. Guarded in e2e `game-towers`. (`HudElement.svelte`)
- **A typed element id the editor cannot enumerate must still work in the picker.** A node authored in the scene graph, or one naming another document's element, still has to run. (`HudElementPicker.svelte`)
- **Picking a reference is not editing a layout.** The armed click changes no selection and moves nothing, and Escape cancels the pick before anything else. (`src/lib/hudDocs.js`: `hudPickArm`)

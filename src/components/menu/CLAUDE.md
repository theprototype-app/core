# Menu components: rules

Drawers, modals and HUD pills in `components/menu`, plus the shared shells they sit on (`ToolboxWindow`, `ToolIcon`, `ContextMenu`, `DragRow`, `WindowShell`).

## Panels and notes
- **Drawer and modal visibility goes through stores plus `hidePanels` / `restorePanels`.** Modes that clear the screen hide and restore panels through them. (`stores/appStore.js`)
- **`AnnotationMarkers.svelte` is presentation only, driven by the `noteMarkers` store.** `AnnotationPins.svelte` keeps the in-scene meshes because DOM is invisible in a headset, and its groups stay the anchors in every mode.

## ToolboxWindow
- **Style toolbox content from the shell through its `.tbx-*` classes.** `.tbx-btn` (`tbx-on` armed, `aria-pressed` toggle, `.tbx-danger`, `.tbx-flash`), `.tbx-cmd`, `.tbx-hbtn`, `.tbx-primary`, `.tbx-label`, `.tbx-row`, `.tbx-seg`, `.tbx-tab`. The shell owns its surface from `var(--surface, ...)`. (`components/ui/ToolboxWindow.svelte`)
- **Icons are for tools that get armed; commands render as words.** A row of near-identical small glyphs gets misread and the wrong command pressed.
- **`.tbx-sel` (selected, not armed) is a ring, and its CSS sits after the `aria-pressed` rule.** A selected tool also carries `aria-pressed`, and at equal specificity the tinted well would fill it. An armed tool changes what a viewport click does; a selected one does not.
- **A collapsible section renders no wrapper element.** The body is a grid and rows span it, so a wrapper makes the whole section one cell. (`ToolboxSection.svelte`, `.tbx-sec-head`)
- **The window resizes in width only and caps its height to the viewport with a scrolling body.** The grid reflows by column count; without the cap a tall toolbox hangs its resize grip off the bottom. The `tabs` snippet renders outside the scrolling body so it stays pinned.
- **The narrow-screen bottom sheet sets no z-index override.** Controls sits on `--z-hud`, so the sheet keeps its background under the HUD and pads its contents above it (the Inspector's contract). Drag and grip are off through dragWindow's `inert`.
- **`optionsFocus` is not the armed `faceEditOp`: do not merge them.** It says which tool's options show. `MeshToolOptions.svelte` is layout only; the toolbox keeps the toasts, the flash and the target checks. (`lib/meshToolParams.js`)

## ToolIcon
- **A glyph is `{base, accent?, accentFill?}`.** base is neutral geometry in `currentColor`; accent is what the tool creates or changes, in `--icon-accent`. Only resting and `.tbx-sel` are duotone: armed, danger and toggle states use one colour. (`components/ui/ToolIcon.svelte`)
- **Render the whole glyph sheet when adding an icon.** That is the only way to catch two tools sharing a shape.
- **No per-theme icon assets.** Custom themes are token-only.

## Shared ContextMenu, DragRow, WindowShell
- **Position the ContextMenu with left / top, never a transform.** A transform makes it the containing block for its fixed-position submenus and misplaces them. It caps to the viewport and scrolls vertically, never horizontally. (`components/ContextMenu.svelte`)
- **Use direct listeners where panel chrome stops events.** Svelte delegates handlers, and panels swallow delegated ones: `DragRow`'s key and pointer handlers are direct, and blocking the native menu in a pane needs a direct `contextmenu` listener on the pane root. (`components/ui/DragRow.svelte`, `editors/AnimationWindow.svelte`)
- **`DragRow` is the one numeric field.** SliderRow's box and every Inspector number use it; do not add another.
- **`WindowShell` is chrome only.** Its prefs are local, keyed `ws:<key>:*`, and nothing in it is replicated. (`components/shared/WindowShell.svelte`)

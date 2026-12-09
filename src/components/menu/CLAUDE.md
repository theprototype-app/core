# src/components/menu: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Where UI components live
Files: `src/stores/appStore.js:337` (`hidePanels`), `src/components/play/VRMenu.svelte:179` (`vrmenu-` mesh names), `src/components/PingHighlights.svelte`, `src/components/menu/SimControls.svelte:1`, `src/components/menu/toolbars/SculptToolbar.svelte:172` (`sculptToolbox`)
- `components/menu/*` holds drawers and modals. Their visibility goes through stores plus `hidePanels/restorePanels`.
- `components/editors/*` holds the flow editor and the CodeMirror panels.
- `components/play/*` holds the player and avatars (a photo avatar is a billboard card) and the VR follower panels: Menu, ObjectsPanel, PropertiesPanel, ColorPalette, PrefabsPanel, Keyboard, ChatPanel, Stats. Their control meshes are named `vr<x>-*` and all are grip-grabbable.
- Scene-overlay components: PingMarkers, PingHighlights (a ping that carries a uuid flashes that object's box), PathWaypoints, LockHighlights.
- `SimControls`, `SculptToolbar` and `MeshEditPopup` are runes-mode HUD pills. Precedent: MobileAddButton sits in its own file so onclick does not mix with on:.
- The sculpt and mesh-edit toolbars are toolbox windows on `components/ui/ToolboxWindow.svelte`, with keys `meshToolbox`, `sculptToolbox` and `meshKeysCheatsheet`.

## Scene notes: screen-space markers, in-scene pins, popover, drawer
Files: `src/components/menu/AnnotationMarkers.svelte:35` (`FAN_RADIUS`), `src/lib/annotationsHandler.js:53` (`noteMarkers`), `src/components/AnnotationPins.svelte:235` (`noteMarkers.set`), `src/components/menu/AnnotationPopover.svelte`, `src/components/menu/NotesDrawer.svelte:8`
- `menu/AnnotationMarkers.svelte` is the screen-space marker layer: a pill badge plus a leader line to the exact 3D point. It is presentation only, driven by the `noteMarkers` store.
- An occluded marker fades its fill and dashes its leader while the number stays readable.
- Screen-space clustering collapses overlapping badges into one counted badge that fans out on click.
- `AnnotationPins.svelte` keeps the in-scene meshes as the VR path (DOM is invisible in a headset), and its groups remain the anchors in every mode. The per-note `shape` is a VR-only distinction.
- `menu/AnnotationPopover.svelte` is one card with a view face and an edit face, anchored beside its pin.
- `menu/NotesDrawer.svelte` shows label groups with previous / next traversal and a pins toggle.

## ToolboxWindow: the shared tool-palette shell
Files: `src/components/ui/ToolboxWindow.svelte:124` (`use:dragWindow` options), `src/components/ui/ToolboxWindow.svelte:185` (`max-height`), `src/components/ui/ToolboxSection.svelte:42` (`tbx-sec-head`), `src/components/menu/MeshEditPopup.svelte:894` (`meshToolbox`)
- `components/ui/ToolboxWindow.svelte` drags by the header only (`.move-handle`) and uses `focusStack`.
- It resizes in width only (dragWindow `axis:'x'`): the body is an auto-fill grid of fixed 36px square cells, so a resize reflows the column count while the height hugs the content. It also provides section labels and a status footer.
- Content contract, all styled from the shell via `:global`: `.tbx-label`, `.tbx-row`, `.tbx-seg`, `.tbx-btn` (plus `tbx-on` when armed, `aria-pressed` for a toggle, `.tbx-danger`, `.tbx-flash` for one-shot feedback), `.tbx-cmd` for a text command, `.tbx-hbtn` for a header button.
- The shell owns its surface from `var(--surface, …)`; see the ui-panel gotcha.
- Icons are for tools that get armed; commands render as words. Why: six near-identical 18px glyphs in a row are indistinguishable, and that alone produced two "selects everything" bug reports (Linked next to Loop, All next to Invert).
- An optional `tabs` snippet renders between the header and the body, outside the scrolling body, so the element-mode tabs stay pinned. Its classes are `.tbx-tab` and `.tbx-tab-on`.
- `.tbx-primary` is the pill action (Apply, Commit).
- `.tbx-sel` marks a parameterized tool that is selected but not armed, drawn as a ring. Why: an armed tool changes what a viewport click does and a selected one does not.
- The `.tbx-sel` CSS must sit after the `aria-pressed` rule, which a selected tool also carries. Why: at equal specificity the tinted well would otherwise fill it.
- `.tbx-sec-head` plus `components/ui/ToolboxSection.svelte` give a collapsible section that renders no wrapper element. Why: the body is a grid and its rows span it, so a wrapper would make the whole section one cell.
- The shell has `max-height: calc(100vh - var(--dw-top) - 12px)` and a scrolling body. Why: a tall toolbox hung its own resize grip off the bottom (measured at y=830 on a 720px viewport).

## ToolboxWindow as a bottom sheet on narrow screens
Files: `src/components/ui/ToolboxWindow.svelte:101` (`tbxSheetH:` key), `src/components/ui/ToolboxWindow.svelte:266` (`@media (max-width: 640px)`)
- At 640px and under the toolbox is a bottom sheet (`tbx-sheet`): full width, with a grabber-resized height persisted to `tbxSheetH:<key>`.
- In sheet mode drag and grip are disabled through dragWindow's `inert`.
- The sheet sets no z-index override. Why: Controls sits on `--z-hud`, so the sheet keeps its background under the HUD and pads its contents above it, which is the Inspector's contract.

## Mesh tool options pane and its stores
Files: `src/components/menu/MeshToolOptions.svelte`, `src/lib/meshToolParams.js:136` (`optionsFocus`), `src/lib/meshToolParams.js:25` (`bevelWidth`), `src/lib/meshToolParams.js:49` (`loopCuts`)
- `components/menu/MeshToolOptions.svelte` is the contextual tool options pane: one tool's parameters at a time, and nothing when the tool has none.
- The pane is layout only. The toolbox keeps the toasts, the flash and the target checks, and the Apply buttons call back into it.
- `src/lib/meshToolParams.js` holds its stores: bevel width, segments and profile, loopCuts, bridgeCuts, mergeDistance, symAxis, symKeep, and `optionsFocus`.
- `optionsFocus` says which tool's options show. It is not the same as the armed `faceEditOp`; do not merge the two.

## ToolIcon: duotone custom glyphs
Files: `src/components/ui/ToolIcon.svelte:27` (`PATHS`), `src/components/ui/ToolIcon.svelte:23` (`Glyph` typedef), `src/lib/themes.js:122` (`--icon-accent` in `THEME_TOKENS`)
- `components/ui/ToolIcon.svelte` is the custom stroke set for glyphs lucide lacks: 24px viewBox, stroke-width 2.
- Each glyph is `{base, accent?, accentFill?}`. base is the neutral geometry in `currentColor`; accent is what the tool creates or changes, in `--icon-accent` (a THEME_TOKENS entry that falls back through `--accent`). A plain array is still a base-only glyph.
- One colour per state: armed sets `--icon-accent:#fff`, danger uses the danger red, a toggle uses `currentColor`. Only resting and `.tbx-sel` are duotone.
- Render the whole glyph sheet when adding icons. Why: that is what caught wireframe and subdivide being the same square-plus-cross, and Bevel and Knife both being lucide Scissors.
- No per-theme icon assets, by design. Why: custom themes are token-only, so per-theme artwork cannot scale.

## Shared ContextMenu, DragRow and WindowShell
Files: `src/components/ContextMenu.svelte:105` (left/top positioning, no transform), `src/components/ui/DragRow.svelte:281` (direct `keydown` listener), `src/components/ui/SliderRow.svelte:6`, `src/components/shared/WindowShell.svelte:20`, `src/components/editors/Explorer.svelte:386` (`WindowShell` import)
- The shared `ContextMenu.svelte` caps itself to the viewport and scrolls vertically when tall, never horizontally. Each submenu flips through left / right / top / bottom; never use a transform to position it.
- `components/ui/DragRow.svelte` is the one numeric field: drag to scrub, type with live updates, Up / Down step one minor unit (Ctrl x10, Shift x100), Esc reverts. SliderRow's box and every Inspector number use it.
- DragRow's key and pointer handlers are direct listeners. Why: panels swallow delegated ones.
- `components/shared/WindowShell.svelte` is reusable window chrome: a collapsible, resizable, side-switchable primary sidebar plus a multi-mode secondary panel that reflows opposite it. Snippet slots are topbar, primary, main and secondary.
- WindowShell is chrome only. Its prefs are local, keyed `ws:<key>:*`, and nothing in it is replicated.
- The Explorer is built on WindowShell. Flow is not; parity is deferred.

---
paths:
  - "src/**/*.svelte"
  - "src/**/*.css"
---
# CSS and layout: rules

Cascade and layout traps, fixed positioning, the z-index scale, touch layout and the chrome inset variables.

## Cascade
- **Unlayered CSS beats every Tailwind utility, whatever the specificity.** That covers a component's scoped `<style>` and any plain `.css` imported without a layer. Never redeclare a utility name (such as `.hidden`) in global CSS, and when a scoped base rule must lose to a state, style a marker class from the same scope. (`styles/chat.css`; `ToolboxWindow.svelte`: `tbx-on`)
- **Assert the computed colour, never the class string.** A generated rule can match and still lose; when a hover reveal does nothing, list the matching rules in the CSSOM.
- **Drive a custom checkbox's ON fill through `color`.** The flowbite plugin emits `[type='checkbox']:checked { background-color: currentColor !important }`. (`styles/ui.css`)
- **A `class` on an Icon lands on the child-scope `<svg>`.** Scoped CSS needs `:global(...)` or the style is lost silently.

## Layout traps
- **Lay out by measuring, not by a width breakpoint.** A floating window can be 240px wide on a wide screen, and chrome neighbours change width with their state. Use a ResizeObserver over the concrete elements; a wrapper whose children are positioned has height 0 and passes any overlap test. (`TouchTools.svelte`; `Users.svelte`: `.top-right-chrome`)
- **Rank what a narrow header drops.** An overflowing flex row loses what is last in the markup, which is close and dock: hide expendable pieces first and keep exit and navigation pinned. (`FilePreviewWindow.svelte`)
- **Reserve the widest value's width for a counter.** For "n of N" use `String(of).length * 2 + 1` in `ch`; `tabular-nums` does nothing when a digit is added, and the button under the cursor moves.
- **A multi-instance component scopes its DOM ids.** `<label for>` resolves to the first match on the page, so a second window's label toggles the first's control, and a bare `#id` in a suite matches twice.
- **`opacity` on an ancestor cannot be undone lower down.** To fade content but not chrome make them siblings, fade the content and make every opaque layer under it transparent. Check the composited result, not the CSS value.
- **Click-through goes on the window root.** Set `pointer-events: none` there and opt the header, settings and grip back in; on the body alone the click still lands on the panel behind it. Verify with `elementFromPoint`.
- **With `table-layout: fixed` keep a trailing auto-width cell and set `min-width` to the column sum.** Otherwise leftover width is shared over every sized column and a column drag misses the pointer. (`Explorer.svelte`)
- **`absolute inset-0` inside a scroller pins to the content, not the view.** Offset an overlay by `scrollTop` with the visible height. (`Explorer.svelte`: `#explorer-grid`)
- **A child measured from its parent must not size that parent.** Put it in an absolutely positioned centring layer. (`HudEditor.svelte`)
- **Use `height: 100%` on a `WindowShell` `main` snippet root.** The snippet renders into a block div, so `flex: 1` collapses to 0. (`shared/WindowShell.svelte`)
- **Wrap slotted prose in one block child inside a flex cell.** Every element child is its own flex item, so inline `<strong>` or `<kbd>` breaks one fragment per line. (`SettingRow.svelte`: `.sr-desc`)
- **Take a resize grip's ceiling from the measured container and re-clamp when it shrinks.** A constant cap pushes the grip off a short pane for good. (`AnimationWindow.svelte`)
- **A drag surface full of text needs `user-select: none` and `preventDefault` on pointerdown.** A press on selected text starts a native drag: Chromium then sends no pointermove or pointerup and the gesture hangs. (`HudEditor.svelte`)
- **SVG siblings drawn after the hit target steal the press.** Put the handler on the `<svg>` and decide by coordinate, or mark decoration `pointer-events="none"`.
- **An `<svg>` is a replaced element.** `position: fixed; inset: 0` leaves it at 300x150: a full-viewport overlay needs explicit `width`/`height: 100%`.
- **Canvas `fillStyle` cannot take `var()`.** Resolve tokens with `getComputedStyle` on the root and share one colour function between the DOM and canvas paths. (`hudMinimap.js`: `minimapDotColor`)
- **A class cleared by `onanimationend` needs a `setTimeout` fallback.** `prefers-reduced-motion` suppresses the event and the class sticks. (`MeshEditPopup.svelte`)

## Fixed positioning and page overflow
- **`transform`, `filter`, `backdrop-filter` and container-query containment trap `position: fixed` descendants.** Position menus and popovers with left/right/top/bottom only, render a fixed popup at the component root (not inside the blurred sidebar), and use no container query on a header that hosts menus. (`ContextMenu.svelte`; `Sidebar.svelte`)
- **Every floating window is `position: fixed`.** An absolute element past the right or bottom edge grows the document and slides the fixed chrome during a drag; `overflow: hidden` on `html, body` hides the scrollbars, not the growth. (`dragWindow.js`: `dragWindow`; `Controls.svelte`: `dragMe`)
- **Panels and modals scroll internally.** `routes/+page.svelte` clips `html, body`; do not also clip the canvas wrapper, which risks the WebXR canvas.

## z-index
- **Every page-level z-index is a `--z-*` token from `:root` in `styles/ui.css`.** Write `var(--z-x)`, `z-(--z-x)` or `calc(var(--z-x) + n)` with a small n that stays inside the tier. `npm run check:zindex` fails a literal of 30 or more; a number the code must read back carries `// z-ok: <reason>`. (`scripts/check-zindex.cjs`)
- **Read the tier order in `ui.css`, do not guess.** Chrome sits under docks, sheets, windows and the HUD; popovers under modals; `--z-portal` (selects, context menus, drag ghosts) above modals; action toasts on top. The old names (`--z-drawer`, `--z-menu` and so on) are aliases only.
- **The top layer ignores the scale.** A `showModal()` dialog or a `popover="manual"` element paints above every z-index: put anything that must cover it inside it, and diagnose with `elementFromPoint`, not numbers.
- **The camera PiP frame stays on `--z-canvas-overlay`.** Its picture is drawn by the render loop, so panels and HUD must cover it. (`PipFrame.svelte`)

## Touch and chrome insets
- **There is no `isMobile` store.** Gate with CSS `@media (pointer: coarse), (max-width: ...)`.
- **Touch has no right-click and no HTML5 drag-and-drop.** Give every such action a tap or long-press path (canvas long-press and the `+` HUD button open the viewport menu through `viewportMenuOpener`).
- **Window drag and resize use pointer events, and handles need `touch-action: none`.** Floating windows clamp to the viewport on load and on resize so header buttons stay reachable.
- **Use the `:root` inset variables, not hard-coded offsets.** `--connect-bottom` (docked Connect bar height), `--controls-inset` (Controls HUD footprint on narrow screens), `--bottom-inset` (docked window height).
- **"Connect is docked" is measured, not a breakpoint.** `.connect-docked` on the root comes from `measureDock()`; side drawers cover the top-right chrome only when it is set. (`Connect.svelte`)
- **Bottom-sheet transitions gate on 640px, not on `narrowDrawer` (820px).** Otherwise the 641 to 820 side drawer slides up. (`Inspector.svelte`)

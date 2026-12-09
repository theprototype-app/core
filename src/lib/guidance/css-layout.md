# css-layout: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## The redesign spec lives in the cloud repo
Files: `docs/design/redesign/SPEC.md` (in the `cloud` repo), `docs/design/redesign/mockups/`
- All UI follows the redesign spec `docs/design/redesign/SPEC.md` in the `cloud` repo. Locally that is `../cloud/docs/design/redesign/` from this checkout (`theprototype-app/cloud`).

## Build UI only from the ui primitives
Files: `src/components/ui/WindowChrome.svelte` and its siblings in `src/components/ui`
- Build UI only from `src/components/ui` primitives (WindowChrome, Tabs, Segmented, Chips, Toggle, Button, Badge, SettingRow, PropRow, NavRow, EmptyState, Sheet). Add a primitive there before inventing a one-off.

## Colours, radii, spacing and type come from semantic tokens only
Files: `src/app.css`, `src/styles/tokens.css`, `scripts/check-tokens.cjs`
- Use the semantic tokens in `app.css` only: no raw hex, no ad-hoc Tailwind palette colours in components. Checked by `npm run check:tokens`.

## Every icon goes through Icon.svelte
Files: `src/components/ui/Icon.svelte`, `tests/unit/iconLint.test.js`
- Every icon goes through `ui/Icon.svelte`: sizes 16 or 20 only, custom glyphs as `tool:<name>`. Enforced by `tests/unit/iconLint.test.js`.

## A redesign change must not alter behaviour
Files: `src/components/ui/DragRow.svelte`
- A redesign change keeps DragRow scrubbing, modifiers, click-to-type, shortcuts, undo grouping, peer sync, storage keys and defaults as they are. The behaviour-lock e2e suites must stay green.

## An overflowing flex row drops what is last in the markup
Files: `src/components/editors/FilePreviewWindow.svelte:180`, `src/components/editors/Explorer.svelte:638` (header ResizeObserver)
- Rank a narrow window header: expendable pieces hide first (zoom trio, search box, the window's name); the exit and navigation stay pinned. Test "is the exit still there". Why: the last items are close and dock.
- Measure with a ResizeObserver, never a media query. Why: a floating window can be 240px wide on a 1440px screen.
- No container query. Why: containment makes the header a containing block for `position: fixed` descendants, and headers host menus.

## A counter that gains a digit moves everything after it
Files: `src/components/editors/FilePreviewWindow.svelte:903` (walk counter)
- Reserve the widest value's width: for "n of N", `String(of).length * 2 + 1` in `ch`. Why: `tabular-nums` does nothing when 9 becomes 10, and the button under the cursor moves.
- Reserve, do not pad. Why: padded text reads left-heavy, like a typo.

## Duplicate DOM ids break label for
Files: `src/components/editors/FilePreviewWindow.svelte:1031`, `src/lib/fileWindows.js:55` (single-open cog)
- A multi-instance component scopes its ids or renders them in one instance at a time. Why: `<label for>` resolves to the first match on the page; with two `id="preview-passthrough"` the second window's label toggled the first's setting.
- A bare `#id` in a suite can resolve twice: `#audio-volume` is in the preview player and the Properties pane (strict-mode failure).

## Opacity on an ancestor covers its whole subtree
Files: `src/components/editors/FilePreviewWindow.svelte:104` (window opacity)
- `opacity` cannot be undone lower down, so "fade this but not that" needs the two as siblings. Put the fade on the content with transparent backgrounds on every layer beneath; the chrome, a sibling, keeps its strength. Why: on the root it takes the header and settings pane too.

## Fading a child against its opaque parent only darkens it
Files: `src/components/editors/FilePreviewWindow.svelte:104` (window opacity)
- Every opaque layer under the faded content (the `.ui-panel`) must give way; the header keeps its own surface so the handle stays findable.
- A check reads the composited backgrounds, never the CSS opacity of the styled layer.

## table-layout: fixed shares the surplus out
Files: `src/components/editors/Explorer.svelte:9610` (table), `src/components/editors/Explorer.svelte:7595` (spacer cell)
- Keep a trailing auto-width `<th>/<td>` and set the table `min-width` to the column sum. Why: `table-layout: fixed` spreads leftover width over every column that declares one, so a column drag moves neighbours and misses the pointer (a 72px column rendered 129px); the min-width makes the container overflow, not the page.

## Click-through must stand the panel down, not its body
Files: `src/components/editors/FilePreviewWindow.svelte:825` (passthrough)
- Put `pointer-events: none` on the window root and opt the header, settings pane and resize grip back in. Why: on the content it leaves a transparent hole with the panel behind, and the click still lands on the window.
- Check what is underneath with `elementFromPoint`. Why: `getComputedStyle(body).pointerEvents` reads `none` over the bug. Fading fails the same way.

## absolute inset-0 in a scroller pins to the content
Files: `src/components/editors/Explorer.svelte:8221` (`#explorer-grid`)
- For an overlay over the visible part of `#explorer-grid` (`overflow-y: auto`), offset by `scrollTop` with the visible height. Why: `absolute inset-0` drew the drop highlight a scroll's length above view.
- Not `position: fixed`. Why: it measures against any transformed or backdrop-filtered ancestor.
- The marquee there is absolute on purpose (it scrolls with the cards), so the two cannot share a rule.

## A layout artboard full of text needs `user-select: none`
Files: `src/components/editors/HudEditor.svelte:1623`, `src/components/editors/HudEditor.svelte:488`
- `user-select: none` on the board, preventDefault on the gesture's pointerdown. Why: a drag selects the labels it sweeps, and the next press on that selection starts a native HTML5 text drag. Chromium then sends dragstart/drag/dragend and no pointermove or pointerup, so the gesture hangs with its window listeners attached (Escape does not reach it).

## A canvas `fillStyle` cannot take a `var()` chain
Files: `src/lib/hudMinimap.js:84` (`minimapDotColor`)
- Resolve tokens to literals where the canvas is (`getComputedStyle` on the root) and export one rule both the DOM and canvas paths call (`minimapDotColor`). Why: a split rule drifts. The minimap self dot fell back to a hardcoded green for any token colour while other screens drew that peer as `hsl(hash(id))`.

## A child measured from its parent must not size that parent
Files: `src/components/editors/HudEditor.svelte`, `src/components/shared/WindowShell.svelte:389`
- Put the measured child in an absolutely positioned centring layer, which adds no size to the parent. Why: the HUD artboard reads the wrap's clientHeight and renders a scaled 16:9 stage inside it, so the stage's height became the wrap's and the board hung below the viewport, unclickable (`elementFromPoint` null).
- WindowShell renders its `main` snippet into a block div (`min-h-0 flex-1 overflow-hidden`), so `flex: 1` on the snippet root collapses to 0. Use `height: 100%` against the parent's definite height.

## In a flex container every element child is its own flex item
Files: `src/components/ui/SettingRow.svelte:93` (`.sr-desc`)
- Wrap slot content in one block child, in any flex cell that hosts prose. Why: `SettingRow`'s `.sr-desc` is a flex column, so a description mixing `<strong>` / `<kbd>` rendered one fragment per line ("too many carriage returns").

## Place chrome by measuring the neighbour, not by a width breakpoint
Files: `src/components/menu/TouchTools.svelte:87`, `src/components/menu/Users.svelte:1349` (`.top-right-chrome`)
- A breakpoint is a guess: the touch-tools row stacked on an unfolded phone with room to spare.
- Measure the concrete buttons. Why: `.top-right-chrome` has height 0 (its children are positioned inside it), so an overlap test skips the notes/peers/profile cluster.
- The row starts at 78px, 22px right of the logo's edge: do not measure from the logo. A 14px clearance fits in arithmetic and looks like touching.
- Re-measure on a ResizeObserver over the neighbours. Why: the Connect pill's width changes with its state (a peer connects, the drawer opens) with no window resize or re-dock.

## An SVG sibling drawn after the hit target steals the press
Files: `src/components/editors/AnimationWindow.svelte:1241`
- Put the handler on the `<svg>` and decide by coordinate, or mark decoration `pointer-events="none"`. Why: the ruler's tick `<line>`s are siblings of the `<rect>`, not children, so nothing bubbles to it.
- The tell: `document.elementFromPoint` names a `<line>`.

## A resize grip capped by a constant escapes a short pane
Files: `src/components/editors/AnimationWindow.svelte:153`
- Take the ceiling from the measured container and re-clamp when it shrinks (dock or window resize, undock, a stored pref). Why: a flat 360px clip list pushed its grip off a short pane for good.

## A scoped `<style>` is unlayered and beats every Tailwind utility
Files: `src/components/ui/ToolboxWindow.svelte:313`
- This bites inside the component too: `ToolboxWindow`'s `.tbx-btn { background: transparent }` beat the armed button's `bg-primary-600`, in the dark theme only (other themes' `theme.css` remaps re-apply it with `!important`). Cure: a marker class the shell styles itself (`tbx-on`).
- Tests assert the computed colour, never the class string, which was right the whole time.

## `@apply`-built utilities are invisible to the theme remap
Files: `src/styles/ui.utilities.css:1` (`ui-panel`), `src/styles/theme.css`
- `ui-panel` is `@apply … bg-gray-800`, compiled onto the class; `theme.css` remaps literal `.bg-gray-800` class names, so a `ui-panel` panel stays dark in every theme. Own the surface (`background: var(--surface, #1f2937)`) and keep `ui-panel` for radius/shadow and the bit8/contrast personality hooks.

## `prefers-reduced-motion` suppresses `animationend`
Files: `src/components/menu/MeshEditPopup.svelte:408`
- A class cleared by `onanimationend` needs a `setTimeout` fallback (the toolbox one-shot flash). Why: without the event it sticks forever for those users.

## An `<svg>` is a replaced element
Files: none (general rule)
- `position: fixed; inset: 0` leaves it at its 300x150 intrinsic box and clips every child. A full-viewport overlay needs explicit `width/height: 100%`.

## flowbite forces a checked checkbox's background to `currentColor`
Files: `src/styles/ui.css:30`
- Its plugin emits `[type='checkbox']:checked { background-color: currentColor !important }`, so no background-color wins the ON state of a custom switch. Drive the fill through `color`, not `!important`.

## `transform` traps fixed descendants; the context menu placement contract
Files: `src/components/ContextMenu.svelte:379`, `src/components/ContextMenu.svelte:179` (`ctx:searchHeight`), `src/components/ContextMenuItems.svelte:154`
- CSS `transform` makes an element the containing block for `position: fixed` descendants. Menus/popovers hosting fixed children flip with left/right/top/bottom only.
- Context menus cap to the viewport and scroll vertically (`.ctx-scroll`), never horizontally (`overflow-x: hidden`); fixed submenus escape the root's scroll box. Each submenu decides its flip locally in `openSubmenu`.
- Placement: open at the cursor preferring downward; if it does not fit, shift the whole menu up (never flip across the pointer); a scrollbar only when taller than the window.
- While searching: keep the opening top, cap the flat list height, offer a corner resize grip whose height is remembered per menu kind (`sizeKey` prop, `ctx:searchHeight:<viewport|nodes|object>`, a local pref).
- A row with `revealFilter: true` opens the search box without closing the menu and is excluded from its own results.

## `backdrop-filter` and `filter` trap fixed descendants too
Files: `src/components/menu/Sidebar.svelte:531`
- Render a `fixed` popup at the component root, not inside a blurred/filtered ancestor. Why: inside `.app-sidebar` (`backdrop-blur`) it centered on the sidebar and spilled off-screen, as `backdrop-filter`/`filter` act like transform for `position: fixed`.

## The camera PiP frame sits below the tiers
Files: `src/components/menu/PipFrame.svelte`
- z-index 2 on purpose: its picture is drawn by the render loop, so panels and HUD must cover it.

## z-index: one scale in `ui.css` `:root`
Files: `src/styles/ui.css:80`, `scripts/check-zindex.cjs`
- Lowest first: `--z-canvas` 0, `--z-canvas-overlay` 2 (camera PiP), `--z-chrome` 30 (FABs, Controls pill, side drawers), `--z-selection` 32 (phone strip), `--z-dock` 35, `--z-sheet` 38, `--z-window` 40..44, `--z-phone-bar` 44, `--z-hud` 45, `--z-side-panel` 50, `--z-chrome-top` 300 (logo, undo/redo, Connect, top-right corner), `--z-popover` 1000 (main menu, profile, Add, search), `--z-toast-low` 1050, `--z-modal` 1100, `--z-onboarding` 1150 (What's new, Welcome, tours), `--z-portal` 1180 (selects, context menus, drag ghosts), `--z-toast` 1200 (approvals).
- Use `var(--z-…)` / `z-(--z-…)` or `calc(var(--z-…) ± n)`. `npm run check:zindex` (CI) fails a page-level literal >= 30; a number code reads back carries `// z-ok: <reason>`. Old names (`--z-drawer/-bottom/-viewport/-menu`) are aliases.
- Modals cover the logo. App modals are non-modal `<dialog>`s on `--z-modal`; `ConfirmModal`/`SessionPrompts` are true modals (top layer).

## flowbite 1.x Dropdowns are top-layer popovers
Files: `src/styles/phone.css:83` (`#avatar-dropdown`)
- `popover="manual"` (`:popover-open`) paints above the whole page whatever the z-index (a panel at 996 covered an avatar at 2000). Render an element that must sit over it inside the popover (the profile circle lives in the panel's 1.5rem notch). Diagnose with `elementFromPoint` + a clipped screenshot, not z-index numbers.
- A Dropdown anchors to its `triggeredBy` element: anchor to the visible control (not a wide invisible wrapper like `#avatar-menu`, 208x0) and overlap with a negative `margin-top`.
- floating-ui placement drifts under a mobile viewport (page scale != 1). Pin a fixed chrome edge in CSS (`#avatar-dropdown { left: auto !important; right: 20px !important }`; !important beats floating-ui's inline `left`) and leave it the vertical axis.

## Unlayered global CSS beats every Tailwind utility
Files: `src/styles/chat.css`
- Never redeclare a Tailwind utility name in global CSS. Why: a plain `.css` file imported from a component is unlayered and outranks all of `@layer utilities` whatever the specificity. A stray `.hidden { display: none }` in `styles/chat.css` killed every `group-hover/*:flex` reveal (object-list row buttons, Library cards).
- When a hover reveal does nothing, enumerate the matching rules in the CSSOM. Why: the rule is generated, matches, and still loses.

## Every floating window is position fixed
Files: `src/lib/dragWindow.js:120` (`dragWindow`), `src/components/menu/Controls.svelte:817` (`dragMe`)
- Windows are `position: fixed`, never `position: absolute` (dragWindow, docking, the object list's `dragMe`). Why: an absolute window past the right or bottom edge grows the page's scroll overflow and slides the fixed chrome (Connect bar, profile, corner HUD) during a drag. `html,body{overflow:hidden}` hides the scrollbars but not the growth.

## Touch: no isMobile store, no right-click, no HTML5 drag
Files: `src/stores/appStore.js:469` (`viewportMenuOpener`), `src/components/menu/Controls.svelte:1467` (`MobileAddButton` path)
- There is no `isMobile` store: gate with CSS `@media (pointer: coarse), (max-width: ...)`.
- Touch has no right-click and no HTML5 drag-and-drop. Canvas long-press opens the viewport menu (Scene); the `+` HUD button (`MobileAddButton`, via the `viewportMenuOpener` store) does the same; the node palette adds on tap (a real drag fires no click, so desktop drag is unaffected).
- Window drag and resize use pointer events, not mouse (`dragMe` included). Handles need `touch-action: none`.
- Floating windows clamp width and height to the viewport on load and on `resize` (Flow window). Why: header buttons otherwise land off a narrow screen.

## Chrome and drawers coordinate through CSS variables on :root
Files: `src/styles/ui.css:110`, `src/components/menu/connect/Connect.svelte:221` (`measureDock`), `src/components/menu/Inspector.svelte:408` (`narrowDrawer`)
- Use the `:root` custom props, not hard-coded offsets: `--connect-bottom` (docked Connect bar height, published by Connect.svelte; side drawers tuck under it), `--controls-inset` (bottom Controls HUD footprint on narrow; settings sheets clear it), `--dock-inset` (= `--controls-inset` only at `≤500px`, else 0; docked Flow/Explorer content shrinks by it so its background fills behind the Controls), `--bottom-inset` (docked Flow/Explorer height, for edge-docked windows).
- Connect toggles a `.connect-docked` root class: side drawers cover the top-right chrome only when set, else sit below the profile. "Docked" is measured in JS (`measureDock()`: does the centred pill overlap the corner chrome), not a breakpoint.
- Bottom-sheet mode (Inspector, NotesDrawer) is `≤640px`; its slide-up transition gates on that exact breakpoint, not the `≤820` `narrowDrawer` (floating-corner rounding). Why: the 641 to 820 side drawer would slide up.

## An element off the right or bottom edge grows the document
Files: `src/routes/+page.svelte:16`, `src/lib/dragWindow.js:120` (`dragWindow`)
- Off the right or bottom grows the document (scrollbars, the centred Connect pill shifts); off the left or top does not. Hence `body,html { overflow:hidden }` in `routes/+page.svelte` (panels and modals scroll internally).
- Do not also clip the canvas-wrapper `div`. Why: it risks the WebXR canvas.
- dragWindow lets a window go partly off (about 52px stays grabbable, the top never above its header) and re-clamps it fully on screen through an IntersectionObserver "reveal" when shown again. The object list's `dragMe` mirrors this.

## Every icon goes through Icon.svelte
Files: `src/components/ui/Icon.svelte:309` (`MAP`), `src/lib/ui/icons.js:24` (`iconSize`), `tests/unit/iconLint.test.js`
- Icons are `@lucide/svelte` via `components/ui/Icon.svelte` only: data names (Explorer KIND_ICONS, menu-item defs) and markup (`<Icon name="play" />`, kebab names). Add the name to its MAP (unmapped renders a box, warns in dev). Never `fa-` classes.
- Sizes 16 (inline, menu, rows) or 20 (toolbar, header); 24/32/48 only for placeholder art. Others snap (`$lib/ui/icons.js` `iconSize`); stroke `ICON_STROKE` 1.75; never a `h-*`/`w-*` class. `snap={false}`: authored game-HUD content and the checkbox tick only.
- Custom glyphs: `<Icon name="tool:bevel" />` (ToolIcon.svelte's duotone paths; brief at cloud `docs/design/redesign/icons-brief.md`).
- `tests/unit/iconLint.test.js` fails a component importing `@lucide/svelte` or ToolIcon, an unknown literal name, an off-scale or class-sized icon, or an `icon: '…'` data name missing from the map.
- Icons inherit `currentColor`; semantic colours come from `--icon-*` tokens, never hardcoded grays.
- A `class` on a lucide component lands on the child-scope `<svg>`: scoped CSS needs `:global(...)` or the style is lost silently (cx-chevron, tp-toast-icon, role-caret).
- svg `className` is an SVGAnimatedString: e2e reads `getAttribute('class')` and selects `svg`, not `i`.

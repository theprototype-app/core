# Page recipes: rules

Selectors, gestures and input recipes for one page of a `tests/e2e` suite. App state is read through the test facade (`h.t(page)`, `window.__tp.test.v1`); its rules are in `tests/e2e/CLAUDE.md`.

## Facade and setup

- **A facade key can name a store or a module: check which.** `viewMode` is the store, `viewModeCtl` the module; a module row that shadows a store name breaks suites silently.
- **Read refs first, then mutate.** Never write a store inside its own subscriber.
- **Navigate with `waitUntil: 'domcontentloaded'`, never `networkidle`.** The signalling socket never idles; `h.setupPage` and `h.freshReload` wait on the boot marker for you.
- **Seed a scene with `commandsHandler.sceneCommand('/create box')`.** Geometry names are three types (box, sphere), not "cube". The new object is selected and dynamic.
- **Component-local state needs its own opt-in hook.** One `$effect`, gated on the debug flag, publishes a getter (`window.__outlineDebug()`, `window.__cameraPreviewDebug()`); module probes are plain exports (`cameraHelpers.cameraHelpersDebug()`, `cameraPip.pipDebug()`).
- **`viewportMenuOpener` opens the viewport menu without a right-click.** Call the stored function with `(x, y, forceEmpty)` when the menu, not the click, is under test.
- **Stub the wire to assert "did it broadcast" on one page.** `peers.set({ ...original, send: (m) => captured.push(m) })`, then restore the original. Never `peers.set(null)`: the player component reads `$peers.peer` and throws. Keep real two-peer runs for the receive path.

## Clicks and gestures

- **Project a real point, then click with `page.mouse`.** `h.projectPoint(page, [x, y, z])` of an object's actual position; a fixed pixel guess misses thin or overlapping geometry. A right-click is `mouse.click(x, y, { button: 'right' })`.
- **Check the aim with `elementFromPoint` before a gesture.** A `boundingBox()` is not a hit test: the properties drawer covers the right of the viewport whenever something is selected, modals cover everything, the HUD pill floats over the flow drawer, and an open window can cover another's resize corner. On a click timeout print `document.elementFromPoint` first.
- **Scroll a field into view before `boundingBox()` or mouse work.** `locator.scrollIntoViewIfNeeded()`; an earlier deep link leaves it off screen and the events land nowhere.
- **Drag a gizmo by its real picker.** `const helper = controls.getHelper?.() ?? controls`, traverse for the mesh named for the axis, project its world position (`gizmo-orbit-leak`). The gizmo visuals live in that helper: hiding `controls` hides nothing.
- **Drag a toolbox window by `.toolbox-title`.** The header midpoint lands on header buttons, which refuse to drag.
- **Give every synthesized pointer event its `clientX`/`clientY`.** They default to 0, which `docking.js` reads as the left dock zone and persists for the next run.
- **Ignore `setPointerCapture: No active pointer` in a synthesized drag.** It is expected for synthetic pointer events; do not count it as a page error.
- **Custom chrome that fails actionability is clicked in page context.** `page.evaluate(() => document.querySelector('#x').click())`; a tree-row context menu is `el.dispatchEvent(new MouseEvent('contextmenu', { clientX, clientY, bubbles: true }))` (`packs-explorer`). Use this only when the click itself is not under test.
- **Dispatch a synthesized wheel on the canvas, not on `window`.** At the target, capture and bubble listeners run in registration order, so a capture-phase claim cannot be tested from `window`.
- **Pin the flow viewport before aiming at a node.** xyflow fits the view at mount, so nodes seeded later land anywhere: set it through `window.__flowViewport`.
- **A file drop is a `DataTransfer` built in `evaluate`.** `dt.items.add(new File([bytes], name, { type }))` fills `dt.files` for an OS drop (`packs-drop`); `explorer-drop` holds a valid 1x1 PNG (`createImageBitmap` rejects a broken one).
- **Capture a download with the event.** `const [dl] = await Promise.all([page.waitForEvent('download'), trigger]); await dl.path()`.
- **A phone layout needs `{ hasTouch: true, isMobile: true }`.** Width-gated CSS shows after `setViewportSize`; measure CSS vars such as `--dock-inset` with `getComputedStyle` and geometry with `getBoundingClientRect`.

## Panels, menus, fields

- **A nav button toggles.** `p[title="Node editor (N)"]` opens the pane in one section and closes it in a later one. First opening needs the real opener (a bare `bottomDock.activateDock('flow')` leaves `.svelte-flow` unmounted); later sections set `flowGraphClose` false and activate the dock.
- **The node editor's scope follows the selection.** Creating an object selects it, so the pane shows that object's empty graph: deselect first and assert `activeGraphId === 'scene'` as a premise.
- **Some panels cannot be open together.** `bottomDock` closes the Explorer when a Flow-family panel becomes the visible tab.
- **Rows exist only inside an expanded section.** Settings renders no `.setting-row` until `settingsSection` names the section; an Inspector section renders no children while collapsed (seed `localStorage["inspector:sec:<label>"] = "open"` or use `inspectorScrollTo`).
- **Match an Inspector section header with `startsWith`.** `button.ui-section-label` holds the label and a glyph. Clicking an open header collapses it and removes its widgets.
- **The numeric field is `.dn-wrap` with `.dn-input` inside.** It is a real input: typing applies live, Escape reverts.
- **Context menus:** items are `role="menuitem"` and a group item contains its submenu's text, so match `/^Exact label$/`. `.ctx-filter-input` is always mounted, `.ctx-match` rows exist in search mode, `[data-ctx-active="true"]` is the keyboard cursor. A submenu is a fixed div with no role: suites locate it that way, do not add one.
- **A sr-only checkbox is clicked through its `label`.** Give the toggle an id when a card carries more than one.
- **Icons are `svg` elements.** Read classes with `getAttribute('class')`; `className` on an svg is not a string.
- **Reopen a panel to assert a control's ON styling.** A read right after a synthetic click races the binding; reopened, the state comes from stored data.

## Toasts and shortcuts

- **Find a toast with `h.toast(page, text)` or `h.toastShown`, or read `.tp-toast-text`. Never `getByText`.** The same words sit in the screen-reader live region (`#a11y-live-polite`), so `getByText` matches two elements and `isVisible()` throws in strict mode. `check:e2e` flags the unscoped form.
- **Sticky toasts never expire.** Click their action or call `dismissToastById(id)`; do not wait them out. Approve a connection with `h.approveButton(page)`, never a literal label.
- **Press shortcuts as `ControlOrMeta+...`, in `keyboard.press` and in click modifiers.** `Control+` alone is wrong on macOS.
- **Read a label or tooltip that names a key from the page.** The page knows its platform (`keyLabel.js`); a hard-coded "Ctrl+S" is red on macOS.
- **Measure HUD spacing through the grid's own variables.** Read `--hud-inset` and `--hud-gap` (through a `var()`-sized probe element), never literal pixels: they scale with the UI.

## Connector suites

- **Wait on the answer event, never on a wall-clock number.** Every connector answer is frame-paced and a software-GL page draws under 2 fps. `connector-timeline` is the model: its `ex()` waits for the answer and ends early only when the connector is no longer connected; `HANG_MS` is a hang guard, not an expectation.
- **Do not set `toastsInDrawerOnly` on a page that must approve.** It hides the approval card.
- **For a "no new wire" check compare message windows before and after the calls.** Clock pings and index re-sends flow all the time, so an absolute zero is never true.

## Mesh edit

- **Sections of `#mesh-edit-popup` are collapsible and absent while closed.** `#mesh-sec-cleanup|symmetry|display|collider`; the open state persists under `tbx:sec:<key>`. Tool parameter panes (`#mesh-op-params`, `#bevel-params`, `#loopcut-params`) render only while that tool is selected.
- **Selection command ids are per mode.** `#mesh-sel-all` in faces, `#mesh-sel-eall` / `#mesh-sel-vall` in edges and vertices (same for invert); a faces id matches nothing elsewhere.
- **Bevel, Loop cut and Bridge apply on the grid click when their precondition holds.** The pane then adjusts live (`faceEdit.opAdjustState`, `#mesh-adjust-revert`); unmet, `#mesh-op-hint` names the reason. Assert one-undo as a property (undo returns the pre-op geometry), never stack depth (`mesh-adjust`).
- **Edge extrude needs an open surface.** A box has no border edges: delete a face first.
- **Say which face highlight you mean.** `face-edit-overlay` is the selection, `face-edit-hover` the cursor wash.
- **Notes: read the desktop marker from the DOM.** `.marker-badge` and `.marker-num`; the in-scene pin meshes render only in VR. Markers cluster with distance and app chrome sits above them: frame the note first and click the badge in page context (`notes-v2`).

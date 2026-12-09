# Single-page recipes: anchors, gestures, the debug hook list

Reference for the `e2e-verify` skill: read the part you need (grep the bold rule or the suite name), not the whole file. Older notes say `window.__stores`: that object is gone, read it as the test facade `window.__tp.test.v1`, reached from Node with `h.t(page)` (see `tests/e2e/CLAUDE.md`).

## The debugStores hook — the ONLY sanctioned test API

The init script (helpers does it) sets `localStorage.debugStores='true'` +
`hasSeenDisclaimer='true'`. App.svelte then publishes `window.__stores` = all stores
spread + modules: `meshEdit, vrControls, autosave, voiceChat, annotationsHandler,
flowRuntime, history, materialsHandler, objectActions, commandsHandler, moduleSDK,
drawMode, pathCapture, lockControl, prefabs, physics, joints, possess, handModels,
terrainSculpt, userModules, environment, sceneMusic, animatedImports, fileHandler,
sceneBounds, cameraClip, ping, sessions, geometryEdit, lightParams, shadowDefaults,
palette, viewModeCtl, inputRuntime, shortcutsRegistry, themes, vrRadialMenu,
vrPalette, vrWindowPoses, vrKeyboard, faceEdit, avatarModel, explorer, bottomDock,
explorerDrop, assetShare, soundRuntime, dungeonPlay, sceneAssets, THREE,
GLTFExporterModule, snapping, flowSockets, networkQuality, packs, customNodes,
nodesHandler, nodeCatalog, objectMenu, flowGraphsCtl, objectFlow, vrSleeve,
gridSettings, cameraBookmarks, cameraObjects, cameraHelpers, cameraPreview,
cameraPip, addObjects, multiTransform, objectOrigin, bvhPicking` (+ from the
flowStore spread: `flowGraphs, activeGraphId, setActiveGraph, allNodes, allEdges,
findNodeAnyGraph, SCENE_GRAPH`; `moduleSDK.pointerRayNow()` = the api.pointerRay
internals, `moduleSDK.applyModuleMessage(msg)` = simulate a PEER's module message
through the real applier path). Naming trap: `__stores.viewMode` is the
STORE (from the sceneStore spread); the viewMode MODULE is `viewModeCtl` — a module
key that shadows a same-named store silently breaks tests (#12 lesson). Also on the
stores spread: `viewportMenuOpener` (Scene registers its context-menu opener here —
call `$viewportMenuOpener(x,y,forceEmpty)` to open the viewport/create menu without
a right-click).

**Never dynamic-import `/src/lib/x.js` from page code to reach a singleton** — once
vite HMR-timestamps the app's copy you get a SECOND module instance (empty stores,
false FAILs; this bit us twice). If a module you need isn't in `__stores`, add it to
the App.svelte debug hook as part of your change.

Read a store (and never write a store inside its own subscriber — read refs first,
then mutate):

```js
const value = await page.evaluate(() =>
  new Promise((r) => window.__stores.objectsGroup.subscribe((g) => r(g?.children.length))()));
```

## Single-page flow

- `goto(url, { waitUntil: 'domcontentloaded' })` (NOT networkidle — peerjs sockets never
  idle), ~4s wait, then `waitForFunction(() => window.__stores?.moduleSDK)`.
- UI anchors: bottom nav `p[title="Object list (O)"]` / `p[title="Node editor (N)"]`;
  play `#play-button`; object rows `#object-list p[id]`; search `#object-search`;
  modules manager via `#open-modules-manager` (drawer: `closeMenu.set(false)` first)
  or `modulesOpen.set(true)`; module cards `#module-card-<id>`; draw `#draw-toolbar`;
  dungeon `#dungeon-panel`; script editor close `#script-panel-close`.
- **Real-mouse GIZMO drags**: never guess a pixel offset from the object — find the
  actual picker and project it. `const helper = controls.getHelper?.() ?? controls;`
  then `helper.traverse(n => { if (n.isMesh && n.name === 'X') pick = n })`,
  `pick.getWorldPosition(v).project(cam)` → screen px (gizmo-orbit-leak). three keeps
  the gizmo VISUALS in that helper object, so `controls.visible = false` hides
  nothing — hide the helper.
- **Panels scroll**: a field can be off-screen (`y: -664`) after an earlier
  deep-link/scroll in the same suite — `await locator.scrollIntoViewIfNeeded()`
  before `boundingBox()`/mouse work, or the events land nowhere and the failure
  looks like broken behaviour.
- Inspector section HEADERS are `<button class="ui-section-label">` containing the
  label AND a `−`/`+` glyph — match with `startsWith`, never `===`. A collapsed
  section renders no children, so query its contents only after expanding
  (`localStorage["inspector:sec:<label>"] = "open"` before load, or the deep-link
  store `inspectorScrollTo`).
- The numeric field is `.dn-wrap` (wrapper, carries `.dn-scrub`/`.dn-focus`) with
  `.dn-input` inside — the old `.drag-number` button is gone. It is always a real
  input: typing applies LIVE, ↑/↓ step one minor unit (Ctrl ×10, Shift ×100), a
  drag scrubs, Esc reverts.
- Context menus: `.ctx-filter-input` (always mounted, focused, collapsed until you
  type), `.ctx-match` rows in search mode, `[data-ctx-active="true"]` = the keyboard
  cursor, `.ctx-grip` = the search-list resize handle, and a SUBMENU is a fixed div
  with NO role attribute (several suites locate them that way — do not add one).
- **MESH tests: a fresh `BoxGeometry` is INDEXED.** `position.count / 3` is **8**, not
  12, and reading a triangle's corners as `position[ti*3 + k]` reads unrelated vertices
  and invents diagonal normals. This bit FOUR separate premise checks across 15-G and
  M1-M6 — always `geo.index ? geo.index.count : geo.attributes.position.count`, and
  index corners through `geo.index.getX(...)`. Anything that has been through
  `convertToMesh` / `applyMeshGeo` / a face op IS non-indexed, which is why the same
  helper passes in one suite and lies in the next.
- **Assert the COMPUTED style, not the class string**, whenever a component's scoped
  CSS could beat a utility (it is unlayered, so it does). The armed toolbox button
  carried `bg-primary-600` in `className` while rendering fully transparent in the dark
  theme; only `getComputedStyle(el).backgroundColor` caught it. Same shape as the
  global-`.hidden` trap, one scope down.
- **Render-count checks: calibrate the passes, don't assume one.** Each mesh is drawn
  once per pass (shadow map + colour = 2 here), so isolate an object by toggling
  `visible` across two `renderer.render` calls and derive the multiplier from a
  known-good state (`drawn / tris`) instead of hardcoding it. `renderer.info.render
  .triangles` after `reset()` is the measurement — it is how "the merged mesh renders 0
  of its 28 triangles" was proven.
- Mesh-edit anchors: toolbox root `#mesh-edit-popup` (a `ToolboxWindow`: header
  `.toolbox-header.move-handle`, body `.toolbox-body`, footer `.toolbox-status`, grip
  `.dw-resize`); modes `#mesh-mode-vertices|edges|faces`; granularity
  `#mesh-gran-quad|face|triangle|shell|object`; ops `#mesh-op-<op>` (armed carries
  `mesh-op-active` + `tbx-on`); cleanup `#mesh-fix-normals|merge` + `#mesh-shading`;
  edges `#edge-move|bevel|dissolve` + `#edge-sel-count`; session cancel
  `#mesh-edit-cancel` with the inline `#mesh-cancel-confirm` / `#mesh-cancel-yes` /
  `#mesh-cancel-no`; the key list is its OWN window `#mesh-keys-popover` opened by
  `#mesh-keys-help`. Sculpt `#sculpt-toolbar` + `#sculpt-op-*`.
  **18-C reshaped this window** and several old anchors are gone: the modes are a
  TAB BAR (`.tbx-tabs`, still `#mesh-mode-*`) OUTSIDE `.toolbox-body`; the whole-mesh
  work lives in COLLAPSIBLE sections (`#mesh-sec-cleanup|symmetry|display|collider`,
  Cleanup and Symmetry CLOSED by default — their contents are not in the DOM until
  the header is clicked, and the open state persists in `tbx:sec:<key>`);
  `#mesh-keys-help` moved into the window HEADER; `#mesh-deselect`, `#edge-loop` and
  `#edge-clear` were retired for the word commands that duplicated them. Tool
  parameters are CONTEXTUAL now — `#mesh-op-params` (extrude/inset), `#bevel-params`,
  `#loopcut-params`, `#bridge-params` render only while that tool is selected, and
  every numeric field inside them is a DragRow (`.dn-input`), not a number input.
  **19-A P2 flipped the parameterized-op contract AGAIN** (deliberately): a grid
  click on Bevel / Loop cut / Bridge now APPLIES IMMEDIATELY when the op's
  precondition holds (bridge: two closed matching pieces; bevel: a bordered
  target) and the pane becomes a live ADJUST panel — label "Adjusting <op>",
  rows re-run the op on change, `#mesh-adjust-revert` (✕) reverts, scrub-end /
  a 300ms typed-input debounce settles. Precondition unmet → nothing applies and
  `#mesh-op-hint` names the reason with the old Apply button offered. Engine
  state is readable via `__stores.faceEdit.opAdjustState`; the header gained
  `#mesh-undo`/`#mesh-redo`. Consequences for suites: geometry equality must be
  compared as the CANONICAL SOUP (`trisToPositions(readTriangles(...))` — a
  fresh primitive is indexed, replays are soups); assert one-undo as a PROPERTY
  (Ctrl+Z returns the pre-op geometry), never stack depth; and `toolbox-window`
  drags `.toolbox-title`, not the header midpoint — the midpoint lands on the
  new header buttons, which rightly refuse to drag the window. Reference suite:
  `mesh-adjust.test.cjs` (26 checks incl. revert-retraction and two-peer settle
  parity).
  **Selection commands are TEXT buttons whose ids are PER MODE** — `#mesh-sel-all` in
  faces but `#mesh-sel-eall` / `#mesh-sel-vall` in edges / vertices (same for
  `invert`/`einvert`/`vinvert`), so a selector hardcoding the faces ids silently
  matches nothing in the other two modes.
- **19-A P5 suites + anchors**: `mesh-edge-vertex-ops` (P5a: `#edge-delete`,
  `#mesh-delete-verts`, `#mesh-fix-triangulate`, `#mesh-fix-quads`; the
  undo-restores-the-quad-partition counterfactual lives here) and `mesh-ops-p5b`
  (`#edge-subdivide`, `#edge-extrude` + `#edge-extrude-params`,
  `#mesh-op-duplicate`, `#mesh-smooth` + `#smooth-params`). P5b test techniques
  worth reusing: prove a welded chain by UNIQUE CORNER COUNT (6 welded vs 7 =
  torn); derive extrude offsets in-test from the documented chain-normal rule
  at TWO distances; Jacobi smoothing (pre-pass reads) so factor-1 results are
  derivable exactly; a real-gizmo "peel" asserts sources byte-unchanged while
  copies move. Edge extrude needs an OPEN surface — a box has no border edges
  (delete a face first).
- The face highlight is TWO meshes: `face-edit-overlay` = the SELECTION (opacity ~0.45)
  and `face-edit-hover` = the cursor wash (~0.14). A check for "is this face
  highlighted" has to say WHICH — they were one mesh until a deselected face kept
  looking selected under the cursor.
- `objectActions.flyTo(pos, target, duration)` divides by `duration` — passing **0**
  makes the first frame `NaN`, which NaNs the camera and then the spatial-audio panner
  (`Failed to set the 'value' property on 'AudioParam'`). Use a real duration and wait.
- Synthetic `pointerdown/up` on a `dragWindow` header logs harmless
  `setPointerCapture: No active pointer` page errors — expected for synthesized events;
  don't count them in a pageerror guard for drag tests.
- Programmatic scene setup: `__stores.commandsHandler.sceneCommand('/create box')`
  (geometry names are capitalized THREE types — box/sphere/Button…, NOT "cube").
- Icons are `@lucide/svelte` `<svg>` components (Font Awesome removed): select
  `svg` not `i`, and read classes via `getAttribute('class')` — svg `className`
  is an SVGAnimatedString object, `.includes()` on it throws/fails silently.
- Flow graphs: set `flowNodes`/`flowEdges` locally **and broadcast** `nodecreate`/
  `edgecreate` per node/edge like the UI does — relying on the 10s nodesync heal is
  slow and rate-limited (30s) → flaky.
- Viewport clicks: `helpers.projectPoint` a REAL object/point position, then
  `mouse.click` — fixed pixel guesses miss thin/overlapping geometry (the piano
  black-key lesson). Right-click must be a real `mouse.click(x,y,{button:'right'})`.
- Context menus render `role="menuitem"`; group items CONTAIN submenu text — anchored
  regex `/^Exact label$/` + `.last()` if needed.
- Action toasts have buttons now — `getByRole('button', { name: 'Approve' })` etc.
  Toast entries may be STICKY (`{id, sticky:true, kind:'info'}` — restore-session,
  first-run notice, share-or-stash): they never auto-expire and never fold into
  "+N more", so don't wait them out — click an action or `dismissToastById(id)`.
  State that lives INSIDE a component (not a store) needs its own opt-in hook,
  gated on `debugStores` — the pattern is one `$effect` publishing a getter:
  `window.__outlineDebug()` → `{selected, locked}` mesh counts,
  `window.__cameraPreviewDebug()` → `{preview, hasObject, cameraMounted,
  controlsMounted, defaultCamera, defaultIsMine}` (this is what settled the "is the
  camera swap broken?" question: the component said `defaultIsMine: true` while a
  stale page said otherwise). Module-level probes are plain exports:
  `cameraHelpers.cameraHelpersDebug()`, `cameraPip.pipDebug()`,
  `colliderHelpers.colliderHelpersDebug()`.
  The outline effect isn't in `__stores` (it lives in Outline.svelte) — read it via
  `window.__outlineDebug()` → `{selected, locked}` mesh counts (debugStores-gated).
- **Scene notes (15-H)**: the desktop marker is a screen-space DOM badge, so read it
  from the DOM (`.marker-badge` + `.marker-num`, leader lines in `.marker-lines`),
  not from `pinsGroup` — the in-scene meshes only render in VR now (the pin GROUPS
  stay live as anchors, which is why `annotation-anchor` is unaffected). App chrome
  (Connect bar, z 300) sits ABOVE the marker layer (z 28), so a badge under it fails
  Playwright's actionability check — click it in page context. Markers CLUSTER at
  34px, so from a distance there is no `#1` to click: frame the note from its own
  pin (`annotationWorldPosition` → `flyTo`) first. `notes-v2` also carries a
  frame-lag guard (spin the camera, compare each badge against the pin projected
  with the live camera) — it was verified to FAIL when a one-frame lag is
  reintroduced, which is the only reason to trust it.
- **Camera assertions**: never assert the pose you *asked* for —
  `OrbitControls.update()` re-derives the camera position from its spherical state.
  Park the camera, READ the resulting pose, compare against that. And a synthetic
  click races Svelte's binding: to assert a control's ON styling, reopen the panel
  so the state comes from STORED data instead of measuring right after the click.



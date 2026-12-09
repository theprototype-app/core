# hud: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## HUD documents and their sync
Files: `src/lib/hudDocs.js:627` (`setHudDocFor`), `src/lib/hudDocs.js:429` (`hudDocKeyFor`), `src/lib/hudSync.js:170` (`beginHudGesture`)
- `hudDocs` deliberately has `shaderGraph.js`'s shape (keyed documents that replicate, save four ways and undo): monotonic stamp, normalize at every boundary, preserve a newer peer's fields. It is a leaf (svelte/store only).
- Keys are `'scene' | objectUuid`. Why: a game prefab will want its own overlay and retrofitting a key later is a migration.
- A doc keyed by a camera marker's uuid renders only while you look through that camera, and the artboard borrows that camera's aspect. Camera attachment needs no other concept.
- `hudDocKeyFor(graphId)` = the object's own doc if it exists, else scene. Why: this un-strands every object graph.
- `setHudDocFor` is the single write path, with a monotonic per-key stamp.
- An unknown element `kind` is preserved verbatim and skipped at render, never deleted (the normalizeAnnotation/scenePost rule).
- `at` is a per-element stamp, declared and unread, so a future per-element merge is additive.
- The anchor is the 9-grid plus pixel offsets, never 0..1 fractions. Why: fractions stretch text and borders on resize.
- `hudSync` carries `hud` / `huddelete` / `huds` / `gethuds`, the `'hud'` history kind and `beginHudGesture` / `endHudGesture` (one history entry and one broadcast per drag). Its module body calls `registerHistoryKind`, so nothing in history's import subtree may reach it.
- The authored document replicates latest-wins and the runtime half never replicates (golden rule 8). An element's live text is derived from the already-replicated flow graph so every peer computes the same string; a button press rides the existing `nodetrigger` path. Do not add runtime message types for derived state.
- Sync is whole-doc, not per-element. Why: a gesture already collapses to one broadcast; per-element would need its own ordering, latest-wins per element and delete tombstones.
- Screen visibility (`hudScreenOverride`, `src/lib/hudDocs.js:77`) is per peer on purpose (one player on the start menu while another plays). The node card says so, because it is otherwise reported as "my peer doesn't see the menu".
- Screens have a nullable `active` (so "only when asked" is real) and `showWhile`: a menu hides itself when the game starts with no wiring, and that is the only thing that can put a late joiner on the right screen.
- The `hudRuntime` store (`src/lib/hudDocs.js:137`) is throttled to about 10 Hz and written only on change. Why: the layer is real DOM.
- A module's game overlay must not hand-roll a z-index inside the `--z-window` band (dungeon-realms `#dr-gui` at 900 and dungeon `#dungeon-panel` at 40 did): author a HUD instead.

## HUD flow nodes
Files: `src/lib/nodes/families/hud.js`, `src/lib/flowRuntime.js:1587` (`setHudRows`), `src/components/editors/nodes/HudNode.svelte`
- The node group is `hudscreen` / `hudtext` / `hudbar` / `hudbutton` / `hudtimer` / `hudlist`, all through one `HudNode.svelte` card (the ShaderNode precedent).
- A score display is `counter -> hudtext`; it needs no code.
- `hudscreen` acts on the trigger stamp edge, not per frame. Why: a live pulse reads the same time, so a toggle would flip at 60 Hz.
- `hudtimer` derives its remaining seconds from `triggerStampFor`, so every peer reads the same number with no clock of its own.
- `hudlist` is an element written into by id (`setHudRows`), never a value that flows. Why: the socket system has no arrays.
- `hudlist` is authorable three ways: the pane's rowsText, the `hudrows` node on stamp edges (rows derive per peer, no message), and `api.hud.rows` with journalled restore. `api.peerNames()` (`src/lib/sdk/world.js:45`) gives a module the names for such rows.
- `hudinput` reads an input value: a slider as a number, a dropdown as its index in its own option list (what a Switcher wants), a toggle as 1/0, a field as text.
- `hudset` writes a value on the trigger stamp edge, never per frame. Why: it would fight the player's own pointer at 60 Hz. An optional `options` input on `hudset` drives dropdown options.

## HUD element kinds and input values
Files: `src/lib/hudKinds.js:657` (`paletteGroups`), `src/lib/hudDocs.js:156` (`hudValues`), `src/lib/hudSync.js:131` (`hudvalue`), `src/lib/hudImages.js:39`, `src/lib/hudRichText.js:37`
- `hudKinds.js` is the element registry (the `registerPostEffect` schema / `nodeCatalog` params precedent) and imports nothing. Each kind declares its own `fields` / `style` / `defaultSize` / group; the palette and the properties pane both render from it, so adding a kind is one entry.
- The `fields` vs `style` split is explicit because they are stored in different places (`el.<key>` vs `el.style.<key>`).
- An element param is the authored value: what shows with nothing wired and the runtime fallback. Never a second source of truth.
- `hudImages.js` has shaderTextures' cache / awaiting / listener-retry shape, resolving an Explorer hash to an object URL. Do not reuse ShaderTexturePicker for it. Why: a DOM `<img>` cannot take a THREE texture and that picker's ready test is the texture cache, so it would sit on "loading" for ever.
- The four input kinds (slider / toggle / dropdown / textfield) hold a value: a third kind of state beside the authored document and the derived runtime, authored by the player at play time and not derivable from anything replicated.
- `hudValues` is local per peer; an element opts in to sharing with `shared`. Why: a volume slider is mine and a difficulty setting is the host's; the wrong default makes my volume change everyone's, and nobody files that as a sync bug.
- The shared half is the one runtime message of the HUD line: `hudvalue` / `hudvalues` / `gethudvalues`, latest-wins per element on a monotonic stamp. Why per element: different people touch values at once, unlike a document.
- Values are play-time state: a restore clears them and no snapshot holds them.
- `hudRichText.js` renders a token tree through `{#each}`, so a hostile string is never markup.
- `api.registerHudElement` adds module kinds (cloudMount shape plus `{update, destroy}`). A user-scripted `custom` kind keeps its code in the document (the script-node trust model) and shows an error chip on throw.
- Game pack: minimap (a top-down 2D plot, not a render target), iconrow / progressradial / hotbar / damageflash off a `pulse` runtime channel. Menu pack: keyhint / tabs / scrollpanel / confirm with declared `subPress` sub-ids. Style presets apply as one gesture.
- The `debug` kind is a collapsed pill (state / round / elapsed / vars / per-player mode chips / module lines / fps). Click-to-expand is local. It uses a 500 ms sampler because half its sources have no store signal.
- `minimapDotColor` (`src/lib/hudMinimap.js:84`) is the one colour rule: self = the theme accent resolved to a literal, every other peer = `peerColor(id)`. Why: a hardcoded green self beside id-hash peers made two screens disagree about one person.
- `showFacing` draws heading wedges; `facingAngle` (`src/lib/hudMinimap.js:99`) is one atan2(z, x), because canvas +y is world +z.

## HUD actions: bindings are graph nodes
Files: `src/lib/hudActions.js:71` (`PRESSABLE`)
- `hudActions.js` is a curated catalog as plain data (the `buildObjectMenuItems` shape) plus a builder that creates the source node, the action node and the edge as one replicated `flownodes` undo entry. It follows flowTools' path verbatim, including the handle-qualified edge id that peer dedupe depends on.
- The builder reuses an existing press node, so three actions on one button share one source.
- The Actions section is a view on the graph: it scans `allNodes()` for hud nodes naming the element and walks one hop downstream to describe each binding in words. The artboard badges a wired element so a dead button is visible.
- Offer press actions only to kinds in `PRESSABLE` (kinds that fire), which is not the same as `interactive`. Why: a slider is interactive and fires nothing, so "Start the game" on it could never fire.
- A toggle does both: it writes its value and pulses (what a Sound on/off control wants).
- The catalog also reaches playanim / sound / particles / impulse / reset-counter / toggle-visibility as chain actions.

## HUD editor tools
Files: `src/components/editors/HudEditor.svelte`, `src/lib/hudArrange.js:63` (`arrangeOp`), `src/lib/hudViewportDrag.js:274` (`startHudViewportDrag`), `src/lib/viewportOverrides.js:46`
- `HudEditor.svelte` is a `FLOW_FAMILY` member on UvEditor's shell (see the flex-feedback gotcha for artboard sizing). The play-mode dock snapshot in `Controls.svelte` (`flowDockSnapshot`) needs its `hud` lines or the tab never comes back after play mode.
- The editor is WYSIWYG: content at 1:1 inside a transform-scaled stage (never scale boxes without text). Adds land at the cursor, and the palette's drag-drop lands on the artboard.
- `hudArrange.js` imports nothing: 9 align / distribute / equalize ops as data over absolute stage rects, written back through each element's own anchor (`offsetsFrom`, size first in the same patch). Each op is one hud gesture.
- Select and marquee are a tool pair, a mode and not a modifier. Why: a plain drag already means deselect.
- The artboard context menu's Add submenu is categorized from the same `paletteGroups()` the palette renders.
- `hudViewportDrag.js`: right-drag an element in the live viewport. It finds the element by rect. Why: a `pointer-events: none` box is invisible to `elementsFromPoint`.
- The HUD is hidden in the viewport while authoring: `viewportOverrides` has a `hud` key (the first real `renderLayer` caller) with `hudPreviewInViewport` (`src/lib/hudDocs.js:119`) as the eye toggle.
- The eyedropper seam is two write-once stores, `hudPickArm` / `hudPickResult` (`src/lib/hudDocs.js:575`), not a callback, with a token. Why: the field lives in the node editor and the artboard in the HUD editor, and a second armed field must not consume the first one's answer.
- Components in `src/components/hud/` (HudLayer, HudElement, HudElementPicker): see `src/components/hud/CLAUDE.md`. Game shell, menu input mode and pause: see src/lib/guidance/game.md.

## A registry that renders `{#each}` rows asserts key uniqueness over itself
Files: `src/lib/hudKinds.js:432` (`progressradial`), `src/lib/hudKinds.js:80` (`TEXT_STYLE`), `tests/e2e/hud-content.test.cjs`
- A kind must not list a style field its base carries. Why: `progressradial` repeated a `TEXT_STYLE` field, the duplicate `{#each}` key made svelte throw and the properties pane died. The `hud-content` suite asserts the invariant across the registry.

## A reference field accepts a name as well as an id
Files: `src/lib/hudDocs.js:374` (`resolveScreen`), `src/lib/hudDocs.js:561` (`resolveElement`)
- `resolveScreen` takes either. Why: a picker shows names, so a node authored by hand, a template or an AI carries either, and `hudscreen` given a screen name rendered nothing, silently.
- `resolveElement` exists for the same reason: a field showing a raw id cannot tell a real button from nothing, which made a `<datalist>` read as a filter.

## `interactive` does not mean "fires a press"
Files: `src/lib/hudActions.js:67`
- Do not key an action catalog on `interactive`. Why: a slider is interactive and emits nothing; it was offered "Start the game", a binding that could never fire.
- When a flag gains a second population, re-read every consumer that uses it as a proxy for something narrower.

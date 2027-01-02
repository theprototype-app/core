---
paths:
  - "src/lib/hud*.js"
  - "src/lib/nodes/families/hud.js"
  - "src/components/editors/HudEditor.svelte"
  - "src/components/editors/nodes/HudNode.svelte"
---
# HUD: rules
HUD documents, their sync, element kinds, input values, flow nodes, actions and the editor tools. Layer, element and picker components: `src/components/hud/CLAUDE.md`.

## Documents and sync
- **Write a document only through `setHudDocFor`, and normalize at every boundary while preserving a newer peer's fields.** One write path keeps the per-key stamp monotonic; the shape follows `shaderGraph.js` (keyed documents that replicate, save and undo). (`hudDocs.js`)
- **Keys stay `'scene' | objectUuid`.** A doc keyed by a camera marker's uuid renders only while looking through that camera and borrows its aspect; no other attachment concept is needed, and a later key change is a migration.
- **Preserve an unknown element `kind` verbatim and skip it at render, never delete it.** A newer peer's element must survive a round trip. The per-element `at` stamp is declared and unread so a per-element merge can be added later.
- **Anchor on the 9-grid plus pixel offsets, never 0..1 fractions.** Fractions stretch text and borders on resize.
- **Nothing in history's import subtree may reach `hudSync.js`.** Its module body calls `registerHistoryKind`.
- **Wrap a drag in `beginHudGesture` / `endHudGesture`.** One history entry and one broadcast per gesture.
- **Sync the whole doc, latest-wins.** A gesture is already one broadcast; per-element sync would need its own ordering and delete tombstones.
- **Never add a runtime message for derived state.** The authored document replicates and the runtime half does not: live text is derived from the already-replicated flow graph, so every peer computes the same string, and a button press rides the existing `nodetrigger` path.
- **Screen visibility is per peer on purpose (`hudScreenOverride`).** One player sits on the start menu while another plays; the node card says so, because it reads as a sync bug.
- **Use a screen's `showWhile` for state-driven visibility.** It is the only thing that puts a late joiner on the right screen; `active` is nullable so "only when asked" is real.
- **Write `hudRuntime` only on change, at about 10 Hz.** The layer is real DOM.
- **A module's game overlay is an authored HUD, not a hand-rolled z-index inside the `--z-window` band.**

## Flow nodes
- **`hudscreen` and `hudset` act on the trigger stamp edge, never per frame.** A live pulse reads the same time every frame, so a toggle flips at 60 Hz and a set fights the player's pointer. (`nodes/families/hud.js`)
- **`hudtimer` derives its remaining seconds from `triggerStampFor`.** Every peer reads the same number with no clock of its own.
- **`hudlist` rows are written into the element by id (`setHudRows`), never passed as a value.** The socket system has no arrays; `hudrows` derives rows per peer on stamp edges and sends no message. (`flowRuntime.js`)
- **A reference field accepts a name as well as an id (`resolveScreen`, `resolveElement`).** A picker shows names, so a node authored by hand, a template or an AI carries either; an unresolved name renders nothing, silently.

## Kinds and values
- **Add a kind as one registry entry in `hudKinds.js`.** The palette and the properties pane both render from its `fields` / `style` / `defaultSize` / group. `fields` live on `el.<key>` and `style` on `el.style.<key>`.
- **A kind must not list a style field its base carries.** The duplicate `{#each}` key makes svelte throw and the properties pane dies (`TEXT_STYLE`). Suite `hud-content` asserts it across the registry.
- **An element param is the authored value: what shows with nothing wired and the runtime fallback.** Never a second source of truth.
- **Input values (`hudValues`) are local per peer; an element opts in with `shared`.** A volume slider is mine and a difficulty setting is the host's; a shared default makes my volume change everyone's.
- **`hudvalue` / `hudvalues` / `gethudvalues` is the HUD's one runtime message, latest-wins per element.** Different people touch values at once, unlike a document. Values are play-time state: a restore clears them and no snapshot holds them. (`hudSync.js`)
- **Do not reuse ShaderTexturePicker for HUD images.** A DOM `<img>` cannot take a THREE texture and that picker's ready test is the texture cache, so it sits on "loading" for ever. `hudImages.js` resolves an Explorer hash to an object URL.
- **Render rich text as a token tree through `{#each}`, never as markup.** A hostile string must not become HTML. (`hudRichText.js`)
- **Colour minimap dots only through `minimapDotColor`.** Self is the theme accent, every other peer is `peerColor(id)`; a hardcoded self colour makes two screens disagree about one person. (`hudMinimap.js`)
- **`facingAngle` is one atan2(z, x).** Canvas +y is world +z.

## Actions
- **Create a binding as one replicated `flownodes` undo entry: source node, action node and edge together.** Follow flowTools' path, including the handle-qualified edge id that peer dedupe depends on. Reuse an existing press node so several actions share one source. (`hudActions.js`)
- **Offer press actions only to kinds in `PRESSABLE`, never to everything `interactive`.** A slider is interactive and fires nothing, so an action bound to it could never fire. When a flag gains a second population, re-read every consumer that uses it as a proxy.
- **The Actions section is a view on the graph, not a store.** It scans `allNodes()` for hud nodes naming the element, so bindings have one home.

## Editor tools
- **Keep content at 1:1 inside a transform-scaled stage.** Scaling boxes without text breaks WYSIWYG. (`HudEditor.svelte`)
- **Arrange ops work on absolute stage rects and write back through each element's own anchor, size first in the same patch.** `hudArrange.js` stays import-free data; each op is one hud gesture.
- **Select and marquee are a tool pair, not a modifier.** A plain drag already means deselect.
- **Find an element in the live viewport by rect.** A `pointer-events: none` box is invisible to `elementsFromPoint`. (`hudViewportDrag.js`)
- **The eyedropper seam is two write-once stores with a token (`hudPickArm` / `hudPickResult`), not a callback.** The field lives in the node editor and the artboard in the HUD editor, and a second armed field must not consume the first one's answer.
- **Build the palette and the artboard's Add submenu from the same `paletteGroups()`.**
- **The finish card is LOCAL and one lazy file.** `RoundResult.svelte` + `roundBest.js` + `roundBestRuntime.js` load with the first round played; the headset and the AI read `hudDocs.roundCard`, never the rules file (it would pull them into another lazy group). Time counts on a won round only. Suites `round-best`, `round-best-export`.

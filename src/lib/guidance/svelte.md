# svelte: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## SvelteKit 3 shallow entries are async and their state is a string
Files: `src/lib/shallowHistory.js:53` (`afterShallowPush`), `src/lib/shallowHistory.js:73` (`currentShallowState`), `vite.config.ts` (`resolve.alias`), `tsconfig.json:16` (`include`)
- Both history markers (play's `tpPlay`, the Back stack's `tpBack`) go through `src/lib/shallowHistory.js` and nowhere else.
- `goto(url, {shallow, state})` (and the deprecated `pushState`) push the entry only after an awaited route resolve, so a `history.back()` sent in the same tick pops the user's previous page. `afterShallowPush` waits for the push in flight; `currentShallowState()` answers with the in-flight state meanwhile.
- The entry's state is `history.state['sveltekit:metadata'].state`, a devalue string (2.x had a plain object under `sveltekit:states`).
- `page.state` is set after an await in the router's own popstate handler, so a popstate listener reading it sees the entry it just left.
- `$lib` is the repo's own alias (vite.config.ts `resolve.alias` + tsconfig `paths`). tsconfig's `include` mirrors kit 2's globs exactly. Why: a bare `"tests"` pulls in every e2e `.cjs` and reads 55k errors.

## A legacy-mode template call `fn(x)` is untracked beyond its arguments
Files: `src/components/play/VRMenu.svelte:116` (`sectorColor`)
- Pass a store value as a parameter of a template helper call. Why: VRMenu's `sectorColor(s.entry)` read `$vrHovered` inside the helper, so no sector ever repainted.

## A deep `$state` proxy over three objects is a per-frame cost
Files: `src/components/menu/ModuleContent.svelte:33`
- Use `$state.raw` for anything holding scene objects. Why: ModuleContent.svelte held module groups in deep `$state`, so every frame walked them (`deep_read`), 88% of one module's CPU.

## flowbite-svelte's `Button` freezes its class string at mount
Files: flowbite-svelte `Button.svelte:34`, `src/components/menu/dialogs/StorageModal.svelte:221`
- Key any state-dependent paint off `:disabled`/`:not(:disabled)`, the reactive half. Why: `Button.svelte:34` reads the theme through a destructuring `$derived` declaration, which evaluates once, so a button born disabled wears `cursor-not-allowed opacity-50` for ever after `disabled` flips off (the element attribute is a separate reactive derived: it enables while looking refused).
- Every `<Button>` whose `disabled` can change is affected; app-wide survey still owed.

## An invalidation key must name the thing whose change should invalidate
Files: `src/components/menu/dialogs/StorageModal.svelte:71`
- Reconcile against the rows (keep ids the new reading still lists), never against a clock. Why: an `$effect` comparing `scan.at`, a fresh `Date.now()` written by every scan, wiped the storage modal's selection even when the row list came back identical; ticks made while a scan ran were discarded.

## A function called synchronously in an $effect registers its reads
Files: `src/components/editors/ModelPreview.svelte:65` (`spinNow`)
- Reads during the effect's synchronous run are tracked wherever the code lives, even a render loop. Why: `ModelPreview` calls its `loop()` once in the effect body; that read `autoSpin`, so a toggle re-ran the effect, `forceContextLoss` killed the context and the same canvas returned null for a new one.
- Hold the value in a plain `let` kept current by a separate one-line `$effect` (`spinNow`).

## A Svelte action with no parameter never has its update called
Files: `src/components/editors/AudioPlayer.svelte:120` (`routeOutput`)
- `use:action` runs on mount and re-runs only when its parameter changes. Drive live values from an `$effect`; keep the action for mount work. Why: `use:routeOutput` wrote `node.volume`/`node.muted` in an `update()` exactly once: dead fader and mute, and svelte-check is silent.
- Test by reading the element, never the control.
- A prop read inside a rAF callback is untracked and current (but see the synchronous first call rule above).

## A $derived can track the wrong store
Files: `src/lib/sharedLibrary.js:1691` (`canRestoreDeleted`), `src/components/editors/Explorer.svelte:2260` (bin held set)
- Ask whether the derived tracks the store the action writes. Why: the bin's `restorable` used `canRestoreDeleted` (reads the item shelves with `get()`, no dependency) inside a derived tracking `$projectManifest`; a purge leaves the manifest alone, so the card kept offering Restore.

## A helper reading stores with get() registers no dependency
Files: `src/components/Outline.svelte:368` (`resolvedDoc`)
- Touch the store in the effect (`void $store;`) and say why. Why: replacing an `$effect`'s `$postStacks[...]` with `resolvedDoc()` stopped the composer chain re-running.

## A `$derived` cannot see a `get()`
Files: `src/components/hud/HudLayer.svelte:111` (`screensFor`)
- A helper that reads a store through `get()` registers no dependency: `HudLayer` wrote `hudScreenOverride` and did not re-render until some other store write flushed it.
- `($store, expr)` fixes reactivity and fails svelte-check ("Left side of comma operator is unused"). Pass the value as an unused argument to a small helper, `screensFor($hudScreenOverride)`: reactive, typechecks, and the parameter name says why. Same family as a non-reactive registry (`moduleNodeGroups` in a node card).

## A seam whose `register()` re-applies synchronously sits below the `let` its closure reads
Files: `src/components/Outline.svelte:178` (`registerToneMappingOwner`)
- `registerToneMappingOwner(() => stackTonemaps)` above `let stackTonemaps` calls the closure during component init, TDZ-throws and takes the app down. Signature: every suite dies in setupPage's `waitForFunction`. Same family as the module-level `store.subscribe` rule, one scope in.

## A `ThemedSelect` cannot shrink below its longest option
Files: `src/components/ui/ThemedSelect.svelte`, `src/components/ContextMenu.svelte`
- A group name inside each label pushes whatever sits beside the select off a narrow panel. For a list that grows use the shared `ContextMenu` with grouped submenus: it portals itself, clamps to the viewport and has type-to-filter.
- `ContextMenu` has an optional `onclose` callback beside its `close` event. Why: a runes-mode consumer using `on:close` gets a deprecation warning that counts against the baseline, and createEventDispatcher has no attribute form.

## Poking a store does not help a `$derived` that returns the same object
Files: none (general rule)
- A derived compares with `===`, so one that returns the same mutated THREE object never updates, even with a 10Hz poke on `selectedObject`. Return a fresh snapshot per poke (as the `material` derived does), or drop the poke.

## A prop read inside an `$effect` re-runs it on every parent render
Files: `src/components/editors/ModelPreview.svelte:96` (`onStats`)
- Read a callback prop through `untrack` (or after an `await`). Why: consumers pass an inline arrow, new each render, so any parent re-render re-runs the effect.
- Guard renderer creation in a WebGL component. Why: the re-run calls `forceContextLoss`, the same canvas then returns a null context, and three throws `cannot read properties of null (reading 'precision')` inside the effect, killing the svelte flush: unrelated UI fails to mount.

## A plain Map read gives a `$derived` no signal
Files: `src/lib/shaderTextures.js:62` (`shaderTextureFor`)
- `shaderTextureFor` is a Map lookup: notify on every resolve and have the component depend on a tick. Why: a decode finishing is not a store write, so the picker said "loading" forever.

## `Scene.svelte` is `lang="ts"`: use TS syntax there
Files: `src/components/Scene.svelte:1`
- A JSDoc `@type` cast on a `let` is ignored there, so `let x = null` counts against the baseline. JSDoc goes in plain-`<script>` components (the Inspector).

## threlte's context stores are read-only
Files: `src/components/play/PointerLockControls.svelte:63`
- Use `camera.set(...)`. Why: `useThrelte().camera` is a `runeToCurrentWritable` with a getter-only `.current`; `camera.current = x` throws "Cannot set property current".
- Resolve a parent or ref store to a local const and mutate the object. Why: `useParent()` has no `.set`, and `$cameraParent.position.x = v` compiles to `store_mutate` -> `.set()`: "store.set is not a function".
- Both broke the play-mode camera swap and dungeon spawn silently.

## Capture `e.currentTarget` before awaiting in an async handler
Files: none (general rule)
- In an async `on:change`/`on:click` it is null after the await ("Cannot set properties of null"). Seen on the zip input, after `e.target` fixes.

## A flowbite Button's disabled styling can go stale until remount
Files: none (general rule)
- Do not bind flowbite `Button disabled` to fast-changing input state: validate on click and say why inline. Why: the disabled look can stick until the modal reopens, and never reproduces headlessly.
- Install feedback sits in a status region under the field. Why: a toast vanishes while the user fixes the URL.

## File shapes, non-reactive THREE trees, `$derived` identity, svelte-check baseline
Files: `src/components/menu/Inspector.svelte:1189` (`material`), `src/components/shared/WindowShell.svelte:65`, `.github/workflows/release.yml:41`
- Many core files are CRLF + tabs: a node-script rewrite must detect the newline and match the exact tab depth. Why: a wrong-depth match silently misses.
- `lang="ts"` components take TS param types; plain `<script>` ones take JSDoc `@param`, never TS syntax. New .js/.ts must be clean (noImplicitAny).
- Icon-only buttons need `aria-label` (an a11y warning counts against the baseline).
- THREE object trees are not reactive: after mutating `.children` / `.userData` poke `objectsGroup.update(v=>v)`, and rendered components must derive from `$objectsGroup`, or a keyed each on the same ref does not re-render.
- `$derived` compares with `===`: returning the same in-place-mutated THREE object never propagates. Return a fresh snapshot object per poke (the Inspector `material` derived is the reference); adding the store as a dependency alone does not fix it.
- svelte-check baseline: the floor is `check-baseline.json` (errors and warnings), read only by `scripts/check-ratchet.cjs`; CI and the release gate both read it there. Hold it, and ratchet it down (`--update`) when a change removes errors. Never hardcode the numbers anywhere else.
- Svelte 5.5x: an intentional one-time prop read takes `// svelte-ignore state_referenced_locally` (WindowShell is the reference); `<svelte:self>` is deprecated, use a self-import.

## Multi-code `svelte-ignore` needs commas; synthetic events must bubble
Files: `tests/e2e/flow-adjustable-params.test.cjs`
- Svelte 5.5x runes mode honors only the first code of a space-separated `svelte-ignore`. Use commas (`<!-- svelte-ignore a, b -->`), which works in both modes.
- Dispatch synthetic DOM events at attribute-form handlers (`onchange`, `onclick`) with `{ bubbles: true }`. Why: they are delegated, and a non-bubbling `new Event(...)` never reaches the delegation root.

## Do not mix `on:click` and `onclick`; never add `$state` to a legacy file
Files: none (general rule)
- Svelte 5 forbids mixing `on:click` and `onclick` per component: match the file's style.
- In a runes-mode file (any `$state`/`$derived`/`$effect`) use `onclick`/`oninput`. Why: `on:` is deprecated there and each use adds a svelte-check warning against the baseline.
- Runes-mode files cannot use `$:`, and one `$state` in a `$:` file flips it to runes mode and breaks the build.

## a11y warnings count against the baseline: prefer a targeted ignore
Files: none (general rule)
- A keyboard-focusable `<div>` uses `tabindex="-1"` + programmatic `.focus()`. Why: `a11y_no_noninteractive_tabindex` only fires for tabindex `>= 0`.
- A container needing click/drag listeners (grid background, tree drop-row) takes `<!-- svelte-ignore a11y_no_noninteractive_element_interactions a11y_no_static_element_interactions -->`, plus `a11y_click_events_have_key_events` if it has `onclick` and no key handler.
- Prefer the ignore to `role="treeitem"`/`role="button"`. Why: a role can add warnings (treeitem demands `aria-selected` + a tabindex).

## Module-level `store.subscribe` runs at module eval; initialize bound `$state`
Files: `src/lib/meshEdit.js`, `src/lib/faceEdit.js`
- `store.subscribe(cb)` at module level runs cb synchronously: declare every `let` it reads above the subscribe. Why: otherwise the SSR eval TDZ-crashes ("Cannot access 'x' before initialization") and the app fails to boot (a `meshEditTriWire` subscriber read `faceEdited` declared lower). Signature: every suite dies in setupPage's `waitForFunction`.
- Svelte 5.56: `bind:X={undefined}` on a prop with a fallback hard-errors (props_invalid_value). An uninitialized `let fogColor = $state()` bound via bind:hex crashed the scene inspector drawer.

## svelte-awesome-color-picker 4.x: `onInput` prop, one-way `hex`, sky via `editEnvSky()`
Files: `src/lib/environment.js:682` (`editEnvSky`), `src/lib/environment.js:461` (`applyEnvironment`)
- It emits no component events (`on:input` never fires). Use the `onInput` prop; the payload is `{hsv,rgb,hex,color}` directly, not `event.detail`.
- Pass `hex` one-way. Why: it writes its own snapshot back through `bind:hex`, clobbering external writes (env preset, selection change).
- Sky (background/fog) edits go through `editEnvSky()` in environment.js. Why: direct writes to `scene.background`/`scene.fog` are reverted by the next `applyEnvironment()`.

## `$effect` tracks every store read: wrap side work in `untrack`
Files: none (general rule)
- Side reads inside an `$effect` (userdata, globalScene) retrigger it and can hit `effect_update_depth_exceeded`, which unmounts the app. Wrap one-shot side work in `untrack(() => …)`.

## No `bind:value` ping-pong with store round-trips
Files: `src/lib/nodesHandler.js` (`setNodeData`)
- Widgets render from data and write via handlers (`setNodeData`).

## Media elements: `muted` and `volume` are properties
Files: none (general rule)
- Set `muted`/`volume` as properties in an action, not attributes.

## The Threlte Canvas wrapper swallows pointerup and pointermove mid-gesture
Files: `src/components/Scene.svelte`
- Put both on `window`; only `pointerdown` belongs on the canvas.

## Threlte `<T>` `oncreate` passes the ref directly
Files: `src/components/PingMarkers.svelte`
- `CreateEvent<T> = (ref) => void`: write `oncreate={(ref) => …}`, never `oncreate={({ref}) => …}`. Why: the destructure silently captures `undefined` (pins stranded at the origin, PingMarkers' animations dead).

## svelte-awesome-color-picker v4 fires `onInput` once on mount
Files: `src/components/menu/Inspector.svelte:1315` (`sameHex`)
- Every handler ignores a value equal to the one it holds (`sameHex()`; normalise, since the picker round-trips through colord and case/#/alpha differ from `getHexString`). Why: `updateColor()` runs from an `$effect` whose first pass always differs from its empty snapshot, so merely opening a panel detached the environment preset, broadcast colour updates and recorded undo entries.
- Suspect this for any third-party input component: "opening a panel changed my scene" is the signature.

## Never write through a derived store
Files: `src/lib/cameraPreview.js:93` (`activeOrbit`), `src/lib/cameraPreview.js:107` (`setOrbitEnabled`)
- `$store.prop = value` compiles to `store_mutate()` then `store.set()`, which a derived store lacks: `TypeError: store.set is not a function` at runtime, with svelte-check and the build green. Mutate the resolved object (`cameraPreview.setOrbitEnabled()`).
- `$activeOrbit.enabled = x` (derived over previewOrbit + orbitControls) threw in `onPointerUp` before `raycastSelect`, killing only shift-click multi-select. One gesture broken and its sibling fine means a throw partway through a shared handler.

## Never write a store from inside its own subscriber
Files: none (general rule)
- It is an infinite flush loop. Read refs first, then mutate (also inside a test `evaluate`).

## flowbite Modal, Dropdown and toast container facts
Files: none (general rule)
- Modal has no `onopen` (react to the bound store). Dropdown anchors to its previous sibling. The toasts container keeps `pointer-events: none` (children re-enable).

## Stores initialized with `null` or `[]` infer `never`
Files: none (general rule)
- Annotate `writable(null)`/`writable([])` with JSDoc `Writable<any>`. New files stay clean; the legacy implicit-any baseline stays.

## App modals are non-modal native dialogs: never switch to showModal()
Files: `src/styles/ui.css:266`, `src/components/menu/dialogs/ConfirmModal.svelte`
- App modals (Settings/Modules/Sessions/Character/profile/Library) use `modal={false}` (dialog.show()) so chrome above --z-modal stays clickable (Connect bar, approval toasts, ThemedSelect body-portals). showModal() makes everything else inert: body-portaled menus and toasts go visible-but-dead, and top-layer popovers do not escape it.
- The ::before pseudo is the backdrop (no ::backdrop when non-modal); flowbite's outsideclose bbox math treats clicks on it as outside.
- ConfirmModal alone stays truly modal. ESC is a per-dialog onkeydown (no cancel event non-modal).

## A threlte component that remounts comes back with its prop defaults
Files: `src/components/Scene.svelte:2087`
- Snapshot such state at handover and copy it onto the fresh instance, waiting for a different object (the store holds the old one for a beat). Why: `<OrbitControls target.y={1.5}>` unmounts during a camera preview, and exiting threw the look-at point to the origin.

## Svelte 5 delegates onkeydown, onpointerdown and onclick
Files: `src/components/ui/DragRow.svelte`
- For keys and pointer gestures inside panels, attach direct listeners (`use:action` + addEventListener). Why: `onkeydown`/`onpointerdown`/`onclick` attributes run only when the event reaches the app root; the drawer chrome swallows pointerdown and the flowbite dialog swallows Escape. DragRow's Esc-to-revert did nothing, and a drag with no pointerdown jumped by the pointer's absolute x (+22 instead of +2).

## Threlte's camera.current registers no dependency
Files: `src/components/Outline.svelte:303` (`setMainCamera`)
- `camera.current` is a plain property on a CurrentWritable: read in `$effect` it tracks nothing and the effect runs once. Track `$camera` to react to a camera swap.
- Postprocessing passes bake their camera at construction: `composer.setMainCamera(cam)` re-points the built-ins; third-party passes (N8AO) need their own `.camera` set.

## TypeScript syntax in a plain script component breaks the build
Files: `src/components/menu/Inspector.svelte:1`
- Inspector.svelte is a plain `<script>`: one TS annotation fails `npm run build` with `error during build: undefined` (vite dev returns 500; svelte-check never runs). In any non-TS component use JSDoc.

---
paths:
  - "src/**/*.svelte"
  - "src/**/*.svelte.js"
---
# Svelte: rules

Svelte 5 reactivity, legacy-mode and runes-mode files, events and actions, Threlte and the colour picker.

## Reactivity
- **A helper that reads a store with `get()` registers no dependency.** A `$derived`, `$effect` or template that calls it never re-runs when that store changes. Pass the value in as an argument, as `screensFor($hudScreenOverride)` does; `($store, expr)` works and fails svelte-check. (`HudLayer.svelte`: `screensFor`)
- **Check that a `$derived` tracks the store the action writes.** A derived over one store that calls a `get()` helper over another keeps the stale answer when only the second changes.
- **A plain Map or registry read gives no signal.** Notify on every change and have the component depend on a tick store. (`shaderTextures.js`: `shaderTextureFor`)
- **In a legacy-mode template, `fn(x)` re-runs only when its arguments change.** A `$store` read inside the helper is invisible: pass it as a parameter. (`VRMenu.svelte`: `sectorColor`)
- **`$derived` compares with `===`: return a fresh snapshot.** Returning the same in-place-mutated THREE object never propagates, even when the store is poked. (`Inspector.svelte`: `material`)
- **THREE object trees are not reactive.** After mutating `.children` or `.userData` call `objectsGroup.update(v => v)`, and derive rendered lists from `$objectsGroup`.
- **Hold scene objects in `$state.raw`.** A deep `$state` proxy over three objects is walked on every read, a per-frame cost. (`ModuleContent.svelte`)
- **An `$effect` tracks every synchronous read, wherever the code lives.** That includes a function it calls once (a render loop's first run) and a callback prop (consumers pass a new arrow each render). Wrap side work and callback props in `untrack`, or keep the value in a plain `let` fed by its own one-line `$effect`. An untracked loop ends in `effect_update_depth_exceeded`, which unmounts the app. (`ModelPreview.svelte`: `spinNow`)
- **Guard renderer creation inside an effect.** A re-run that calls `forceContextLoss` gets a null context from the same canvas, and the throw kills the whole flush, so unrelated UI fails to mount.
- **Never write through a derived or read-only store.** `$store.prop = v` compiles to `store.set()`, which a derived store, Threlte's `useParent()` and `useThrelte().camera.current` lack: a runtime TypeError with svelte-check and the build green. Resolve the object to a local and mutate it, or use `camera.set(...)`. (`cameraPreview.js`: `setOrbitEnabled`)
- **Never write a store from inside its own subscriber.** It is an infinite flush loop: read refs first, then mutate.
- **No `bind:value` round-trip through a store.** Widgets render from data and write through handlers. (`nodesHandler.js`: `setNodeData`)
- **Code that runs a callback synchronously sits below every `let` the callback reads.** A module-level `store.subscribe(cb)` and a `register(() => x)` seam in component init both call at once; a `let` declared lower TDZ-throws and the app never boots (every suite then dies in the page setup wait).
- **Initialize a bound `$state`.** `bind:x={undefined}` on a prop with a fallback hard-errors (`props_invalid_value`).

## Modes and syntax
- **Match the file's mode.** Never mix `on:click` and `onclick` in one component. A runes file uses `onclick`/`oninput` (`on:` adds a baseline warning) and cannot use `$:`; one `$state` in a `$:` file flips it to runes mode and breaks the build.
- **TS syntax only in `lang="ts"` components.** In a plain `<script>` one annotation fails the build with `error during build: undefined` and svelte-check never runs: use JSDoc there. In a `lang="ts"` file a JSDoc `@type` cast is ignored. (`Inspector.svelte` is plain, `Scene.svelte` is ts)
- **Separate `svelte-ignore` codes with commas.** Runes mode honours only the first of a space-separated list.
- **An intentional one-time prop read takes `// svelte-ignore state_referenced_locally`.** Use a self-import, not `<svelte:self>`. (`WindowShell.svelte`)
- **Hold the svelte-check baseline.** The floor is `check-baseline.json`, read only by `scripts/check-ratchet.cjs`; ratchet it down with `--update` when a change removes errors and never hardcode the numbers elsewhere. New `.js`/`.ts` files are clean under noImplicitAny.
- **a11y warnings count against the baseline.** Icon-only buttons need `aria-label`. A focusable `<div>` uses `tabindex="-1"` plus `.focus()`. A container with click or drag listeners takes a targeted `svelte-ignore`, not a `role` (a role demands more attributes and adds warnings).
- **Annotate `writable(null)` and `writable([])` as `Writable<any>` in JSDoc.** They infer `never` otherwise.

## Events and actions
- **`use:action` re-runs only when its parameter changes.** An action with no parameter never has `update` called: drive live values from an `$effect` and keep the action for mount work. Media `muted` and `volume` are properties, not attributes. (`AudioPlayer.svelte`: `routeOutput`)
- **Attribute handlers are delegated to the app root.** `onkeydown`, `onpointerdown` and `onclick` run only if the event bubbles that far, and drawer chrome and dialogs swallow some. Inside panels attach direct listeners from an action. (`DragRow.svelte`)
- **Synthetic events aimed at attribute handlers need `{ bubbles: true }`.** A non-bubbling `new Event(...)` never reaches the delegation root. (suite `flow-adjustable-params`)
- **Capture `e.currentTarget` before the first `await`.** It is null afterwards.

## SvelteKit
- **Shallow history entries go through `src/lib/shallowHistory.js` only.** The push lands after an awaited route resolve, so a `history.back()` in the same tick pops the user's previous page: use `afterShallowPush` and `currentShallowState`. `page.state` inside a popstate listener still shows the entry just left.
- **Keep tsconfig `include` to the explicit globs.** A bare `"tests"` pulls every e2e `.cjs` into svelte-check. `$lib` is the repo's own alias (`vite.config.ts` and tsconfig `paths`).

## Threlte
- **`camera.current` registers no dependency.** Track `$camera` to react to a camera swap. Postprocessing passes bake their camera: re-point them on a swap. (`Outline.svelte`: `setMainCamera`)
- **`<T oncreate>` passes the ref directly.** Write `oncreate={(ref) => ...}`; a `({ ref })` destructure silently yields `undefined`.
- **The Canvas wrapper swallows pointerup and pointermove mid-gesture.** Put both on `window`; only `pointerdown` belongs on the canvas.
- **A Threlte component that remounts comes back with its prop defaults.** Snapshot state such as an OrbitControls target at handover and copy it onto the new instance, waiting until the store holds a different object.

## Colour picker (svelte-awesome-color-picker)
- **Use the `onInput` prop and pass `hex` one-way.** It emits no component events, the payload is `{hsv, rgb, hex, color}` itself, and `bind:hex` clobbers external writes.
- **Ignore an input equal to the held value.** The picker fires `onInput` once on mount, so opening a panel would otherwise edit the scene, broadcast and record undo. Normalise before comparing. (`Inspector.svelte`: `sameHex`)
- **Sky and fog edits go through `editEnvSky()`.** Direct writes to `scene.background` or `scene.fog` are reverted by the next `applyEnvironment()`. (`environment.js`)

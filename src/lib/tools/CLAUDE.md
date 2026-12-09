# src/lib/tools: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Tool status registry
Files: `src/lib/tools/toolStatus.js:97` (`registerToolRows`), `src/lib/tools/toolStatus.js:182` (`registerFeature`), `src/lib/tools/toolStatus.js:46` (`TOOL_SECTIONS`), `src/lib/tools/builtinTools.js:292` ("Not available yet" rows)
- `lib/tools/toolStatus.js` is a leaf registry: it imports svelte/store only.
- `registerToolRows(section, readable)` registers rows per section. `TOOL_SECTIONS` order: chat, mesh, animation, aibox, agents, desktop. A section shows once a source registers, so a later feature adds its rows with one call.
- `registerFeature({id, label, section, needs, fix?, ready, row})` registers a feature a row turns on.
- A row is: status (`ready | off | setup | error`), Test, Enable / Disable, and the features it turns on.
- Enable / Disable write the existing switches, no new ones: provider is active + master; voice is the additive `aiStt.enabled` (absent = on); desktop is the local pref `tools:blender`.
- No storage key moved when Settings > AI became Settings > Tools & connections. `AiSettings.svelte` keeps the provider forms as sub-pages, `ToolsHub.svelte` is the main view, and `'ai'` is a deep-link alias in settingsNav.
- `builtinTools.js` registers chat, voice, mesh, agents and desktop, plus Animation and AI box rows that say "Not available yet". Those two register no feature. Why: no button exists to gate.
- Test clients import lazily.
- Suites: vitest `toolStatus` (includes the storage migration); e2e `tools-connections`.

## A button whose tool is missing stays visible
Files: `src/lib/tools/toolLinks.js:27` (`explainMissing`), `src/lib/tools/toolStatus.js:244` (`toolsFocus`), `src/lib/tools/toolStatus.js:235` (`toolSummary`)
- Do not hide a button whose tool is missing. `toolLinks.explainMissing(id)` toasts "<label> needs <needs>: set one up in Settings > Tools & connections." and opens the row; `toolsFocus` scrolls to it and flashes it.
- The assistant's system prompt lists the same missing features through `toolSummary`.
- The AI button itself is not gated: the window opens and its welcome offers Connect Claude or Tools & connections.
- The quick prompt bar, the mic, Generate 3D model and Edit in Blender are gated.

## Skies load off the bundle
Files: `src/lib/hdri/skyFetch.js:24` (`SKY_BASE`), `src/lib/hdri/skyFetch.js:55` (`fetchCached`, kind `sky`), `src/lib/hdri/hdriRuntime.js:478` (`hdriStatus` state `unavailable`), `tests/e2e/helpers.cjs:1388` (`routeSkies`)
- Sky loading is `hdri/skyFetch.js`. The five bundled `.hdr` files live in the packs repo under `hdri/`, served by jsDelivr. Base precedence: `VITE_HDRI_BASE`, then `VITE_PACKS_BASE`, then packs@format-1.
- An export reads its own `hdri/<file>`.
- The app fetches skies through the asset cache (`fetchCached`, kind `sky`, keyed by URL), so Settings > Storage shows and clears skies.
- A CDN miss is `hdriStatus: 'unavailable'`: the flat preset plus a retry on `online`, never an error.
- e2e: `h.routeSkies` serves the skies from a local packs checkout. It is opt-in. Why: a route disables the context's HTTP cache.
- Suite: e2e `sky-cdn`.

## Production skies come from the project's own CDN
Files: `src/lib/hdri/skyFetch.js:23` (`VITE_HDRI_BASE`)
- Both cloud env files of the deploying checkout set `VITE_HDRI_BASE=https://cdn.theprototype.app/sky/v1` (R2 tp-community `sky/v1/hdri/` + sums + credits) and `VITE_CSP_EXTRA_CONNECT=https://cdn.theprototype.app`.
- Never use `VITE_CSP_CONNECT_SRC` for this. Why: it replaces the default connect-src.
- Sky files are versioned paths: new or changed content goes to `sky/v2` (then point `VITE_HDRI_BASE` at it). Never overwrite a file under an existing `v<n>`. Why: they are served immutable for 1 year.
- Standing post-deploy check: 5 skies x 3 tiers load from cdn.theprototype.app on the live site, 0 sky requests to jsDelivr, no CSP report.

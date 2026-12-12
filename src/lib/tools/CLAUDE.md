# Tools and connections: rules

The tool status registry behind Settings > Tools & connections. The sky fetch rules below cover `src/lib/hdri/`.

## Registry
- **Keep `toolStatus.js` a leaf: it imports `svelte/store` only.** Sources register into it (`registerToolRows(section, readable)`, `registerFeature`), so a later feature adds its rows with one call and no edit here.
- **Enable and Disable write the existing switches; add no new ones and move no storage key.** Provider is active + master, voice is the additive `enabled` field (absent means on), desktop is the local pref `tools:blender`. `'ai'` stays a settings deep-link alias. (`builtinTools.js`)
- **A "Not available yet" row registers no feature.** There is no button to gate. (`builtinTools.js`)
- **Import test clients lazily.** (`builtinTools.js`)
- Suites: unit `toolStatus` (includes the storage migration), e2e `tools-connections`.

## A button whose tool is missing stays visible
- **Do not hide a button whose tool is missing.** Call `toolLinks.explainMissing(id)`: it says what is needed and opens the row (`toolsFocus` scrolls to it). (`toolLinks.js`, `toolStatus.js`)
- **Do not gate the AI button itself.** Its window opens and offers the set-up paths.
- **Keep the assistant's list of missing features on `toolSummary`.** The prompt and the settings rows must agree. (`toolStatus.js`)

## Skies load off the bundle
- **Fetch skies through the asset cache (`fetchCached`, kind `sky`).** Settings > Storage then shows and clears them. Base precedence: `VITE_HDRI_BASE`, then `VITE_PACKS_BASE`, then the packs CDN. (`src/lib/hdri/skyFetch.js`: `SKY_BASE`)
- **A CDN miss is `hdriStatus: 'unavailable'`, never an error.** Show the flat preset and retry on `online`. (`src/lib/hdri/hdriRuntime.js`)
- **Add a sky CDN to the CSP with `VITE_CSP_EXTRA_CONNECT`, never `VITE_CSP_CONNECT_SRC`.** The second replaces the default connect-src. (`csp.config.js`)
- **Keep `h.routeSkies` opt-in in e2e.** A route disables the context's HTTP cache. Suite: e2e `sky-cdn`. (`tests/e2e/helpers.cjs`)

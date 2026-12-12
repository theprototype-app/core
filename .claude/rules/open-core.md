---
paths:
  - "src/lib/cloudHooks.js"
  - "src/lib/cloudPlugin.js"
  - "src/lib/cloudMount.js"
  - "src/components/CloudSlot.svelte"
  - "OPEN-CORE.md"
  - "LICENSE"
  - "TRADEMARKS.md"
---
# Open core: rules

Rules for the seams a closed cloud plugin uses (`cloudHooks.js`, `cloudPlugin.js`) and for licence hygiene. The plugin contract itself is the committed `OPEN-CORE.md`: document every seam there, not here.

## The seams
- **Everything is inert with no plugin: the open-source build behaves byte-identical.** A seam that changes a message, a dial or a default when no plugin is loaded breaks older peers and the contract. (`cloudHooks.js`, `cloudPlugin.js`)
- **`cloudHooks.js` stays a store-only leaf with no import cycles.** The peer code, the UI and the plugin loader all import it. Put the stores and gates there, and the code that needs app modules in `cloudPlugin.js`. (`cloudHooks.js`)
- **`canApply` allows by default and a plugin can never gate the `ALWAYS_ALLOWED` protocol floor.** Hosts, userdata, cloud, locked and the `get*` requests must always arrive, or role updates and handshakes stall. (`cloudHooks.js`: `canApply`, `ALWAYS_ALLOWED`)
- **New cloudApi members are additive and typeof-probed, with no `CLOUD_HOOKS_VERSION` bump.** A plugin probes the member (for example `cloudApi.dialMeta === true`) and fails closed without it; bump the version only for a breaking change. (`cloudPlugin.js`: `makeCloudApi`)
- **A UI mount is a `(el) => cleanup` function rendered through `CloudSlot.svelte` (the `cloudMount` action).** Core hosts UI it does not own in this one shape, so the plugin's DOM inherits window persistence, focus and the bottom sheet. (`cloudMount.js`, `CloudSlot.svelte`)
- **A bridge store that holds a function is poked, not compared.** A function is never `===` its last value in the svelte store check, so `setMeshJobStatus(fn)` re-reads on every set and on every job-list change, and the plugin re-sets on every change. (`cloudHooks.js`: `meshJobStatus`)

## Admission and dial metadata
- **An automatic admit does everything the manual Approve does: whitelist the joiner, broadcast the roster and dial back.** A joiner only leaves "waiting for approval" on an incoming conn from the host, so an auto-admit without the dial-back leaves the join stuck. (`peerHandler.svelte.js`: `approveDialBack`)
- **Cloud dial metadata is plain JSON of at most 1 KB on the join dial's PeerJS metadata, and with no meta the dial stays byte-identical `{jr:1}`.** An unapproved conn is closed before it opens, so the metadata is the only thing the host reads first. (`peerApproval.js`: `boundCloudMeta`)
- **Remember the meta per peer so a restore re-dial knocks with the same meta.** A re-dial without it reaches the plain approval card. (`peerHandler.svelte.js`: `dialCloud`)
- **`authProvider.decide` degrades to the manual card.** It replaces `authorize` when present; `undefined` defers to `authorize`, a throw falls back to the manual card, `'deny'` refuses with no card, and a `{label}` result is capped at 120 characters. Guard: e2e `dial-metadata`. (`peerApproval.js`)

## Plugin-managed AI presets
- **A managed preset carries `managedBy`; absent means the user's own.** No migration is needed, and the add whitelists in both provider files must keep the field or the seam loses track of its entry. (`ai/providers.js`, `ai/meshProviders.js`)
- **Activation takes two guards: the caller's `activate.<domain>`, and the slot being empty or already the plugin's.** `enable` flips the master switch only when the plugin's entry became active. (`cloudPlugin.js`: `aiPresets`)
- **A seed without activate permission restores the previous active pointer after the add.** `addAiProvider` / `addMeshProvider` auto-activate a first provider, which leaks past the first guard. Guard: e2e `ai-presets`. (`cloudPlugin.js`: `aiPresets`)

## Licence and trademark hygiene
- **`LICENSE` stays the exact MIT text with only its own copyright line.** A preface or a trailing note makes GitHub's licence detection report no licence. (`LICENSE`)
- **Files that are not under MIT (logo, favicon, app icons, the default logo library item) are listed in `TRADEMARKS.md`, never inside `LICENSE`.** (`TRADEMARKS.md`)
- **Every export zip carries `LICENSES.txt`: the engine's LICENSE first, then the third-party notices.** `third-party-notices.txt` is left out of the export manifest because its text rides `LICENSES.txt`. Guard: e2e `export-licences` on the built app. (`export/exportCore.js`: `licencesText`, `scripts/export-manifest.cjs`)
- **The engine's LICENSE is a static `?raw` import in the export builder.** A lazy import is a build file of its own and the build has a file ceiling. (`export/exportBuilder.js`)

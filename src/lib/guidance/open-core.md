# open-core: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## The seams in cloudHooks
Files: `src/lib/cloudHooks.js:271` (`canApply`), `src/lib/cloudHooks.js:23` (`ALWAYS_ALLOWED`), `src/lib/cloudPlugin.js:293` (`makeCloudApi`), `src/components/CloudSlot.svelte`, `OPEN-CORE.md`
- The contract is the committed `OPEN-CORE.md`. A closed cloud plugin loads via `VITE_CLOUD_PLUGIN` or `localStorage.cloudPluginUrl` (`cloudPlugin.js` calls the plugin's `register(cloudApi)`).
- `cloudHooks.js` is store-only with no import cycles. It holds the seams: the `canApply` capability gate, `authProvider`, `sendCloud` / `onCloudMessage` (the `{type:'cloud'}` channel), and the mount stores `connectSlot` / `usersSlot` / `profileSlot` / `drawerSlot`.
- Mount stores render through `CloudSlot.svelte`; a mount is a `(el) => cleanup` function.
- `canApply` allows by default and keeps an `ALWAYS_ALLOWED` protocol floor (hosts, userdata, cloud, locked, the `get*` requests). A plugin can never gate the floor.
- Everything is inert with no plugin: the open-source build must behave byte-identical.
- cloudApi v2 added `mountProfile`, `mountConnectDrawer`, `connectToPeer`.
- `makeCloudApi` is exported for the debug hook.

## cloudApi v2.2: autoaccept, roles, thumbnails
Files: `src/lib/cloudHooks.js:396` (`rolesInfo`), `src/lib/cloudPlugin.js:293` (`makeCloudApi`)
- The `authProvider` autoaccept path must whitelist the joiner, broadcast the roster and dial back the joiner via `get(peers).connectToPeer`. Why: a joiner only leaves "waiting for approval" on an incoming conn from the host; manual approve already dialed back, and an autoaccept that does not leaves the join stuck.
- `rolesInfo` is a store bridge: the plugin publishes `{myId, myRole, amAdmin, order, roleOf(id), setRole(id, role)}` through `setRolesInfo`, and core renders per-peer role controls and gates viewer actions from it.
- `sessionHost()` is an accessor on the api.
- `captureThumbnail(maxW)` renders a fresh frame and reads the canvas synchronously, returning a downscaled JPEG blob, or null in VR. It exists for cloud room thumbnails.

## cloudApi v3.1: dial metadata and decide
Files: `src/lib/peerApproval.js:293` (`boundCloudMeta`), `src/lib/peerHandler.svelte.js:528` (`dialCloud`), `src/lib/cloudHooks.js:408` (`CLOUD_HOOKS_VERSION`)
- Both v3.1 seams are additive and typeof-probed, with no `CLOUD_HOOKS_VERSION` bump.
- `connectToPeer(peerId, cloudMeta)` puts `cloud: <plain JSON, at most 1 KB>` on the join dial's PeerJS metadata (`peerApproval.boundCloudMeta`). Why: an unapproved conn is closed before it opens, so the metadata is the only thing the host reads first.
- The meta is remembered per peer on `PeerConnection.dialCloud`, so a restore re-dial knocks with the same meta. With no meta the dial is byte-identical `{jr:1}`.
- `authProvider.decide(peerId, cloudMeta)` replaces `authorize` when present. Results: `'admit'` (the auto-approve path); `'deny'` (refused with no card: a `jr` joiner hears `denied` through the refusal dial, an older one is closed silently); `{label}` (the normal approval card carrying the label, capped at 120 characters, refreshed by a re-dial).
- Toasts and the drawer's Toasts tab render `approval.label`.
- `decide` returning undefined defers to `authorize`. A throwing `decide` falls back to the manual card.
- `cloudApi.dialMeta = true` is the probe. The cloud rooms plugin fails closed to the plain card without it.
- Suite: e2e `dial-metadata` (two real peers at the end).

## cloudApi v3.1: plugin-managed AI presets and mesh job status
Files: `src/lib/cloudPlugin.js:206` (`aiPresets`), `src/lib/ai/providers.js:238` (`addAiProvider`), `src/lib/ai/meshProviders.js`, `src/lib/cloudHooks.js:424` (`meshJobStatus`)
- `api.aiPresets.userHas(tag)` and `api.aiPresets.seed(tag, {ai, mesh, activate, enable})`: core owns one plugin-managed provider preset per domain.
- A managed preset carries `managedBy` on the `providers.js` / `meshProviders.js` config. Absent means the user's own (no migration), and the add whitelists must keep the field.
- Activation takes two guards: the caller's `activate.<domain>` and the slot being empty or ours.
- Trap: `addAiProvider` / `addMeshProvider` auto-activate a first provider. A seed without permission must restore the previous pointer, or guard 1 leaks through the add.
- `enable` flips the master switch only when our entry became active.
- `setMeshJobStatus(fn)` with `cloudHooks.meshJobStatus` draws one line under each running mesh-job card. It is re-read on every set and on every job-list change. Why: a function is never `===` its last value in svelte's store check, so a set is a poke; the plugin re-sets on every change.
- Suite: e2e `ai-presets`.

## Cross-scene presence seam
Files: `src/lib/cloudHooks.js:471` (`scenePresence`), `src/lib/cloudPlugin.js:419` (`setScenePresence`)
- `cloudHooks.scenePresence` is the rolesInfo bridge one domain over: the rooms plugin publishes the project's other rooms as `{id, name, scene, hostPeerId, members: [{peerId, name, mode}]}` plus an `invite` transport.
- Users renders per-room groups with mode chips. Watch is disabled with the reason shown (it cannot reach outside the mesh). Invite appears only when the plugin provides it.
- The popover host also opens on cross-scene presence alone. Why: being alone in your scene is when "where is everyone" matters.
- cloudApi v2.4 adds `setScenePresence` / `currentScene` / `playModes` / `peerRoster`.
- Plugin half (cloud repo): rooms records carry `{scene, members, invites}` (PB fields in `pocketbase-setup.md`), presence is a 30 s poll, invites ride the sender's own room record (self-expiring after about 2 min), and Join = `connectToPeer` (the ordinary join sync lands them in the scene). Plan: cloud `plans/core/roadmap-21g-projects-presence.md`.

## Licence and trademark hygiene
Files: `src/lib/export/exportCore.js:218` (`licencesText`), `src/lib/export/exportBuilder.js:29` (LICENSE `?raw` import), `scripts/third-party-notices.cjs:256` (`renderText`), `scripts/export-manifest.cjs:52` (`third-party-notices.txt` left out)
- `LICENSE` stays the exact MIT text; only the copyright line (`2024-2026 AlexZ005 and contributors`) is its own. Do not add a preface or a trailing note. Why: GitHub's licensee read either as NOASSERTION (measured).
- The files that are not under MIT (logo, favicon, app icons, `static/library/default/ThePrototypeLogo/*`) are listed in `TRADEMARKS.md`, never inside `LICENSE`.
- Every export zip carries `LICENSES.txt` beside `CREDITS.txt`, built by `exportCore.licencesText`: the engine's LICENSE first, then `third-party-notices.txt`.
- The engine's LICENSE is a static `?raw` import in exportBuilder. Why: a lazy import was a build file of its own (the build file ceiling).
- `third-party-notices.txt` is the text twin of the notices page (`renderText` in `scripts/third-party-notices.cjs`, emitted by the build). It is left out of the export manifest because its text rides `LICENSES.txt`.
- The export's README.txt carries `README_OWNERSHIP_LINE`.
- Suite `export-licences` runs on the built app; `LICENCE_BASELINE=1` runs the before-proof assertions instead.

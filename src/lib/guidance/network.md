# network: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## PeerConnection: dispatch, handshake, leaving
Files: `src/lib/peerHandler.svelte.js:2587` (`sendHandshake`), `src/lib/peerHandler.svelte.js:1532` (the `canApply` gate), `src/lib/peerHandler.svelte.js:2492` (`conn.on('data')`)
- `peerHandler.svelte.js` holds the `PeerConnection` class. All incoming messages dispatch in `conn.on('data')`.
- The first dispatch line is the open-core capability gate (`if (!canApply(...)) return`). Keep it first (see src/lib/guidance/open-core.md, 'The seams in cloudHooks').
- `sendHandshake` fires on connection open. It pushes locked, hosts, userdata, module versions and environment, and requests the full-state syncs (`getobjects`, `getnodes`, `getannotations`, `getmodulestate`, `getnodedefs`, and `gettriggers`, see 'Trigger log sync').
- `leaveSession()` closes every conn with explicit teardown and never calls `peer.destroy()`. Why: the invite id must stay valid.
- The constructor parses an invite's `~srv` tail before creating the Peer (`applyInviteServerOverride`).
- `markPeerJoined` and `sessionHost` are set on approval.
- `peer.connect()` returns undefined when the signaling link is down. Every call site must guard it. Why: an unguarded dial threw and stranded the request.

## Trigger log sync (triggerSync)
Files: `src/lib/triggerSync.js:81` (`sendTriggers`), `src/lib/triggerSync.js:129` (`applyRemoteTriggers`), `src/lib/flowRuntime.js:229` (`triggerHistoryAt`), `src/lib/flowRuntime.js:284` (`staleTrigger`)
- Shape: the same as gameSync / hudSync. Data lives in the leaf store, the wire code lives in `triggerSync.js`, and there is no history kind. Why: the trigger log is runtime state.
- `flowTriggers` is what every stateful node derives from (latch set/reset, once, counter, random's reroll seed, a module's `ctx.trigger`). The handshake must ask for it with `gettriggers`. Why: nodesync's hash compare covers only the graph, so without it a joiner starts empty and sees every collected object back on the table.
- `gettriggers` is on the `ALWAYS_ALLOWED` floor (the `getnodes` precedent). A request is floor; its reply is content and stays gateable.
- The reply payload (`triggerLogPayload`) is pruned to nodes that still exist. Why: `applyNodeTrigger` never prunes, so the log accumulates every deleted id, and the prune also stops us answering with a scene we just stashed.
- The payload is a plain object (about 559 bytes for a whole played round). The raw-bytes rule for arrays of about 40k elements does not apply.
- Merge: per node, the entry with the newer `lastT` wins, ties keep ours, and the count travels with the stamp. This is right for Counter (re-stamps per bump), Latch set/reset (count zeroed, state in the stamp), Once (0 or 1 at the same instant) and random (ignores it).
- One thing stays approximate: a Latch's toggle parity, which re-bases on the next set/reset.
- Arriving history must fire nothing. That is one number, `triggerHistoryAt` (0 unless a restore happens), folded into the shared `staleTrigger` so every action family inherits it, plus three explicit calls where no shared cutoff exists (`hudscreen`, `hudset`, `hudrows`).
- Do not rely on `actionSeenAt` alone for that. Why: a joiner's nodes take their cutoff on the first tick, but a peer that loaded the scene and sat in the editor before dialling has nodes first-seen at load time, so a pulse made in between is newer than the cutoff and would act.
- `updateDerivedPulses` (`src/lib/flowRuntime.js:2989`) is the one place a restored log could desync the numbers (a joiner re-derives every past Delay/Once moment and would push it into a Counter that already carries the bump). It seeds the dedupe key and refuses; a moment still in the future completes normally.
- There is deliberately no `handleDisconnected` cleanup. Why: the log is keyed by node, not by peer.
- Suite: e2e `trigger-log-sync`.

## Library bytes on the wire (pointer)
- The `assetstart` / `assetchunk` / `assetmissing` protocol and its caps are in src/lib/guidance/library.md, 'Asset bytes: chunk protocol and caps'.

## Hide my IP
Files: `src/lib/hideMyIp.js:4`, `tests/e2e/lib/miniTurn.cjs`
- Per device. Set `iceTransportPolicy: 'relay'` on the live Peer's `options.config`. Why: PeerJS builds every RTCPeerConnection (dialled, answered, data, voice) from that object at that moment.
- Never set it in `resolvePeerOptions`. Why: `undefined` there means PeerJS's own defaults, and a `config` would replace them.
- Fail closed: no relay server = the dial fails with a sentence, never a direct try.
- A link already up keeps its route (no renegotiation). A Settings reset does not switch it off.
- Suite `hide-my-ip` needs a local slot: the browser must reach `tests/e2e/lib/miniTurn.cjs`, a small real TURN server that counts the bytes it carried.

## Per-peer rate limits
Files: `src/lib/peerRateLimit.js:30` (`rateKind`), `src/lib/peerRateGate.js`
- Per device. Per-peer token buckets for discrete edits and chat (`rateKind`; null for streams and state replies, which keep flowing), checked right after `canApply`. The session host is exempt.
- A refused sender hears one `ratelimited` every 30 s (it is on the `ALWAYS_ALLOWED` floor), and the host/admin gets a notice with Remove.
- Play-guest contacts are charged here too: see permissions.md, "A viewer plays the host's game".

## Invite limits
Files: `src/lib/inviteLimits.js:56` (`mintVerdict`), `src/lib/inviteLimits.js:90` (`createJoinGate`), `src/lib/inviteLimits.js:215` (`joinWhyText`), `src/lib/inviteStore.js:291` (`verifyInviteDial`), `src/components/menu/FailedInviteJoins.svelte`
- `inviteLimits.js` is pure: it imports only inviteCore.
- At most 20 live invites per host device and at most 10 minted per 10 min (`mintVerdict`). The window counts mints in `tp:inviteMints`, never records. Why: otherwise mint-forget-mint walks past it. `createInvite` returns `{refused}` and mints nothing.
- A failed proof is never a card: `verifyInviteDial` counts it in `createJoinGate` and it lands in one `failedInviteJoins` row (`FailedInviteJoins.svelte`, lazy, in Toasts + the drawer; a line on `VRPeerApprove`) with Review / Let in / Dismiss. Why: the 12-card cap (`boundApprovals`) drops the oldest card, so a flood pushed a real joiner out.
- More than 10 failures per minute pause invite joins for 60 s (one host toast, Resume now).
- A paused or too-fast re-join (`again`, a token bucket: 2 free, then 1 per 30 s) is refused with additive dial metadata `why: 'invite-paused' | 'invite-slow'` on the `'denied'` result (`joinWhyText`; an older joiner reads "declined").
- Suites `invite-limits`, `block-guest-fix`; `invite-links`' counterfactuals assert the collapsed row. Block toast and `requireApproval`: see permissions.md, "Blocking a guest and Require approval".

## Connection state and the shared dial
Files: `src/lib/connectionState.js:20` (`sessionHost`), `src/lib/peerApproval.js:241` (`requestConnect`)
- `connectionState.js` is store-only: `sessionHost` (the peer that approved our outbound request; null = we host), `peerJoinedAt`, `resetSession`. It also holds `pendingConnectDecision` and `mergeOnConnect` (see rooms.md, "The connect decision").
- Connect state derives from `$peers.openedPeers`, never `userdata.length`. Why: the roster is populated at dial time.
- `peerApproval.js` holds `requestConnect` (the shared dial), `cancelOutboundRequest`, `approvePeer` / `denyPeer`. It is store-only so VR and cloudApi reach them without a peerHandler cycle.

## Wire protocol version (`wireProto`)
Files: `src/lib/wireProto.js:34` (`WIRE_PROTO`), `src/lib/wireProto.js:69` (`myCaps`), `src/lib/peerHandler.svelte.js:1046` (`handleConnection`), `src/lib/peerHandler.svelte.js:320` (`dialOptions`)
- `wireProto.js` is a leaf. `WIRE_PROTO` is 1; absent on the wire = 1, unreadable = refused. It and `myCaps()` ride every dial's metadata (`dialOptions`) and the `modules` message.
- `handleConnection` checks the dial's `proto` before any whitelist, card or wiring. A mismatch answers with a refusal dial (`joinresult: 'denied'` + `refuse {reason, need}`; an older build reads 'denied') and never opens a data channel.
- The receive head is `receive` -> `inboundBudget.admit` -> shape -> `protoGate` -> `proceed`. It latches each link's agreement once (`conn.__protoOk`).
- A link with no dial metadata (an adopted outgoing conn) passes on a proto-1 build and is held (in order, bounded) on a newer one until its `modules`.
- Refused peers (`protoRefused`) get no reconnect window and no mesh-fill redial; a typed Connect clears the mark.
- Lower proto here = the lasting "This session uses a newer version" toast (once per page, `updateCheck.reloadToUpdate`). Higher = `olderPeers` -> People's `#peers-older` line.
- Bump `proto` only for a meaning change; additive things are a `caps` flag (see OPEN-CORE.md).
- `protoAsked(peer)` (a waiting join or a link of ours) is the only source that may latch `staleNotice`. A stranger's dial gets a plain toast at most 1 per minute. Blocked or NaN proto dials close silently.
- `sendJoinResult(..., pool)`: `'user'` (card clicks, never limited), `'auto'` (5/s, 20 in flight), `'stranger'` (2/s, 5 in flight); 1/s per peer, and a newer answer replaces the one in flight.
- Caps keep small primitives. `prunePeerProto` keeps `peerProto` / `peerCaps` / `protoRefused` to 256 each, oldest first, never a live or in-flight link.
- Test hooks: `localStorage.debugWireProto` (beside debugStores) and `__stores.wireProto` (`setProto` for links made from then on, `applied(peer)`, `budget.peaks()` / `limits`). Suite `wire-proto`.

## Inbound wire budget (`wireBudget`)
Files: `src/lib/wireBudget.js:89` (`createInboundBudget`), `src/lib/wireBudget.js:50` (`approxSize`)
- `wireBudget.js` is a leaf. It meters per-peer messages/s and bytes/s (the reliable dataChannel's own `message` events + the fast channel's text length) and caps `object` size (`approxSize`, early exit).
- Drops are counted as `budget:*` in wireErrors with one toast per peer per minute, never a disconnect.
- A `batch` costs 1 + ceil(items/4); each `object` item is capped alone.
- Every in-band data channel is metered. Why: peerjs wires late ones into the same conn.
- `disconnected` / `refuse` are exempt only 4 times per second.
- Suite `wire-flood`.

## commandsHandler
Files: `src/lib/commandsHandler.svelte.js:1379` (`sendObjects`), `src/lib/animatedImports.js:1432` (`sendAnimatedImport`)
- `commandsHandler.svelte.js` holds the receive-side scene appliers and `sendObjects` (GLTF full sync). Animated imports detour through `sendAnimatedImport` as raw bytes.

## Pointers: wire fields owned by other topics
Files: `src/lib/userDataKeys.js:111` (`scrubOutbound`)
- Named mesh parts reach peers only through meshgeo `partNames` / `partBits`. `scrubOutbound` drops `__parts` from the object-JSON wire, and no new wire path for parts is allowed without a security read. See src/lib/guidance/mesh-edit.md, "Named parts".
- The `map` message's optional `slot` and the `materials` message (slot array plus `geometry.groups`): see src/lib/guidance/materials.md, "Material slots in materialsHandler".
- Every node applier / sender takes a target `graphId` (absent = scene): see src/lib/guidance/flow.md, "Node sync across graphs".

## Small presence and voice leaves
Files: `src/lib/lockControl.js:20` (`peerColor`), `src/lib/networkQuality.js:11` (`peerQuality`), `src/lib/voiceChat.js:409` (`setMicMode`), `src/lib/ping.js`, `src/lib/pingAudio.js`
- `lockControl`: request-control and `peerColor`.
- `networkQuality`: local per-peer getStats RTT + relay dot, median. It is not replicated.
- `ping` + `pingAudio`: synth chimes, spatial.
- `voiceChat`: spatial PannerNodes, VR push-to-talk, `setMicMode`.
- Cross-scene presence (`cloudHooks.scenePresence`): see src/lib/guidance/open-core.md, "Cross-scene presence seam".
- Peer-owned variables (`peervars`): see src/lib/guidance/game.md, "Peer-owned variables and per-player chains".

## A peer's look is presence
Files: `src/lib/lookPresence.js:87` (`publishLookState`), `src/lib/lookPresence.js:102` (`sendLookState`), `src/lib/lookPresence.js:115` (`dropPeerLook`), `src/lib/peerHandler.svelte.js:82` (look imports), `src/components/Outline.svelte:361` (`$peerLooks`)
- `src/lib/lookPresence.js` carries a peer's look as presence, in the `campreview` shape: `{camera, mode, overrides:{post,shaders}, look}`.
- The look is sent on change and in the `getmodulestate` reply, and dropped at both `finalizeDisconnect` sites. A new disconnect path must drop it too.
- Watching a peer resolves the post chain from that peer's row (`Outline.svelte`).
- The quality governor still applies on top while watching. Why: the governor is this machine giving up post to hold its frames, which watching must not undo.

## A wire rotation may carry Euler's order string
Files: `src/lib/wireValidate.js:110` (`isQuatOrEuler`), `tests/e2e/move-wire-shape.test.cjs`
- three's `Euler.toArray()` is `[x, y, z, 'XYZ']`. `isQuatOrEuler` accepts the order string. Why: a validator that took 3 or 4 finite numbers only refused every `move` from the gizmo, Align to ground and an Explorer drop (`invalid:move`) and the peer kept the old pose. Suite move-wire-shape.

## An invalid ICE server throws and kills all connectivity
Files: `src/lib/peerServer.js:71` (`iceServers`)
- `iceServers()` needs both TURN username and credential; it drops a partial entry, keeps STUN and says so once. Never emit `credential: c.turnCredential || ''`. Why: Chromium refuses the RTCPeerConnection (`InvalidAccessError: ICE server parsing failed`) while signaling still hands out a peer id, so no data channel ever opens.
- Reachable from the Settings TURN fields, not only `.env`.

## An explicit env host beats the hostname sniff
Files: `src/lib/peerServer.js:126` (`HAS_SELF_HOSTED`), `src/lib/peerHandler.svelte.js:607` (`isLocalDev`)
- In `peerServer` default mode `VITE_PEER_HOST` (`HAS_SELF_HOSTED`) wins; `isLocalDev` (hostname not ending .io/.app) is the no-`.env` fallback; the localhost server is a fourth mode.
- Suites run on `theprototype.app:5173` and never take the localhost branch. When a heuristic and a setting disagree, check which is asked first and whether the test URL dodges it.

## `GLTFExporter` options are the fourth argument of `parse()`
Files: `src/lib/commandsHandler.svelte.js:1748` (`onlyVisible: false`)
- three's constructor takes none, so `new GLTFExporter({...})` discards them silently (`commandsHandler`'s old `{outputEncoding: 'json'}` never did anything).
- Export for a peer with `onlyVisible: false`. Why: `onlyVisible` defaults to true, so a locally hidden object is never sent: a local hide is a delete for every late joiner (a joiner got `"cameras": 0`, because the camera preview hides its marker). A hidden object must replicate, and the receiver shows it.

## A latest-wins stamp must be monotonic per key
Files: `src/lib/shaderGraph.js:302` (`changedAt`)
- Bump past the previous stamp. Why: a gesture writes several times in one millisecond, the edits share a `Date.now()`, and a `>=` guard drops all but the first: drag and undo fail to replicate.
- Refuse only a strictly older document. Why: on an ordered DataConnection an equal stamp arrived later.

## A per-object document can arrive before its object
Files: `src/lib/shaderGraph.js:739` (`reconcileShaderGraphs`)
- Reconcile off `objectsGroup` (debounced). Why: the handshake requests objects and per-object records together and the small reply wins, so the apply finds no target and nothing retries. This also covers undoing an object delete.

## Connected means `$peers.openedPeers`, not `userdata.length`
Files: `src/lib/peerHandler.svelte.js:471` (`openedPeers`)
- Derive "connected" from `openedPeers`; `$peers` ticks (`peers.update`) on every open and close. Why: dialing whitelists the target in `userdata` at dial time, before approval, so a roster-length check shows a phantom peer while pending.

## `peer.id` survives a signaling drop; "is signaling up" is `peer.open`
Files: `src/lib/peerDrop.js:182` (`keepPeerId`), `src/lib/peerHandler.svelte.js:627`, `tests/e2e/net-drop.test.cjs`
- Never use `peer.id` to ask whether signaling is up: use `peer.open`.
- peerjs's `Peer.disconnect()` runs on every signaling socket drop and nulls `id` until re-registration. `peerDrop.keepPeerId` puts an own getter on the one Peer core builds (live id, else the id it was created with); peerjs's `_id`/`_lastServerId`/`open`/`disconnected` are untouched and `reconnectDial` checks `peer.disconnected` itself. Why: with a null id the cloud roles plugin (`getPeers().peer.id`) counted itself alone and wiped its role map (a joiner came back a viewer), and own avatar, own locks, shared-library owner, chat and `atscene` were wrong.
- Suite `net-drop` checks the own id at the cut and roles unchanged by the heal. `E2E_CLOUD_PLUGIN=https://theprototype.pages.dev/cloud-plugin.js` runs any two-peer suite in the deployed condition on a dev server (which loads no plugin by default).

## Object locks: the receiver gates
Files: `src/stores/sceneStore.js:17` (`lockedObjects`), `src/lib/lockHeld.js:19` (`myLocks`), `src/lib/lockControl.js:379` (`gateLockedEdit`), `src/lib/lockTrust.js`, `src/lib/wireValidate.js`, `src/lib/lockMode.js:23`, `src/lib/peerHandler.svelte.js:2587` (`sendHandshake`)
- `lockedObjects` holds remote rows only (`[peerId, uuid, at]`, holder first); own holds are `lockHeld.myLocks`. A `lock` carries the whole held set, `unlock` lets go.
- `gateLockedEdit`: an edit of an object someone else holds is dropped and answered `lockreject`, which heals the sender. Replacing counts as an edit: `object` / `group` / `objectfile` with `override` (`objectfile`: or `replace`) pass the gate for every object they name (`lockTrust.gatedUuids`); the holder's own override passes.
- A glTF `object`'s `uuids` is one id string per node, 1..64, none twice (`wireValidate.isObjectUuidList`, rechecked in the applier, which writes a `refused:object` wireErrors row and never throws). No inbound message may name the receiver's objects group (`addressedUuids`). Suite `wire-uuids-shape` fences its negative rows with a valid object sent after them; every page call has a time limit.
- A tie goes to the earlier `at`, then the lower id. The handshake carries the whole held set (caps flag `lk`, OPEN-CORE.md).
- A held object is read-only in Properties (`HeldBanner`, `heldReadOnly.js`), its flow opens view-only, and the viewport shows the holder's avatar (`lock-avatar` child of the highlight; suites counting highlight boxes skip it).
- Letting go: Release / Keep holding in the row menu, Object list chips, 5 min idle expiry asked 30 s before (`lockIdle.js`, never while alone), and both sides let go at the top of `sendHandshake(..., {heal:true})`.
- Room lock mode (`lockMode.js`): `select` (default) or `edit`, where the first sent edit takes the object (claim ahead of the edit on the same ordered conns) and it frees 3 s after the last. Host-only writer (an admin under roles); `lockmode {mode, at}` latest-wins; the host's handshake carries it only once set.
- Roster changes are tied to the connection that made them (`rosterOrigin.js`). Suites: lock-gate, lock-held-ui, lock-release, lock-mode, roster-origin.

## Connect: adopt an open inbound conn, wire data on outgoing conns
Files: `src/lib/peerHandler.svelte.js:1043` (`wireData`)
- The host closes the joiner's original conn before approval; WebRTC often never signals it and a reopen can wedge mid-ICE. So peerHandler adopts an open inbound conn as the send channel when the outgoing one is dead, wires `wireData` on outgoing conns too (the remote may answer over them), and `restoreConnection` closes the stale conn, then retries with backoff.

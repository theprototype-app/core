---
paths:
  - "src/lib/peerHandler.svelte.js"
  - "src/lib/peerApproval.js"
  - "src/lib/peerDrop.js"
  - "src/lib/peerServer.js"
  - "src/lib/peerRateGate.js"
  - "src/lib/peerRateLimit.js"
  - "src/lib/connectionState.js"
  - "src/lib/dialBackQueue.js"
  - "src/lib/hideMyIp.js"
  - "src/lib/invite*.js"
  - "src/lib/wire*.js"
  - "src/lib/wire/*.js"
  - "src/lib/lock*.js"
  - "src/lib/lookPresence.js"
  - "src/lib/triggerSync.js"
  - "src/components/menu/FailedInviteJoins.svelte"
---
# Network: rules

The `PeerConnection` class, dialling and the handshake, the inbound gates, invites, locks and the small sync leaves. See also `replication.md`, `rooms.md`, `permissions.md`.

## Inbound gates (never trust a peer's bytes)
- **Every inbound message passes the whole receive chain, in this order.** `inboundBudget.admit`, shape validation, `protoGate`, then in `dispatch`: `canApply` (the open-core capability gate, first), the sender's-own rewrite, the rate gate, `canApplyByRoom`, the drafts gate, `gateHolds`, the objects-group refusal, the lock gate. A new type is a case below them; nothing applies data before them. (`peerHandler.svelte.js`)
- **Validate every new wire field in `wireValidate.js` and recheck in the applier.** An applier refuses with a `wireErrors` row and never throws. A glTF `object`'s `uuids` is one id string per node, bounded, none twice (`isObjectUuidList`), and no inbound message may name the receiver's objects group (`lockTrust.js`: `addressedUuids`). (suite `wire-uuids-shape`)
- **A rotation validator accepts Euler's order string.** three's `Euler.toArray()` is `[x, y, z, 'XYZ']`; a numbers-only check refuses every gizmo `move`. (`isQuatOrEuler`; suite `move-wire-shape`)
- **Meter every data channel of a conn in the inbound budget.** peerjs wires late channels into the same conn. Over budget is a counted drop (`budget:*`), never a disconnect; each `object` in a `batch` is capped alone. (`wireBudget.js`; suite `wire-flood`)
- **Classify every new discrete edit or chat type in `rateKind`.** Null is for streams and state replies only. The session host is exempt; a refused sender hears `ratelimited` (on the `ALWAYS_ALLOWED` floor) at a bounded rate. (`peerRateLimit.js`, `peerRateGate.js`; unit `peerRateGate`)
- **An edit of an object another peer holds is dropped and answered `lockreject`.** Replacing counts as an edit: `object` / `group` / `objectfile` with `override` or `replace` pass the lock gate for every uuid they name (`gatedUuids`). A new replacing message must be added there. (`lockControl.js`: `gateLockedEdit`; suite `lock-gate`)
- **Named mesh parts reach peers only through `meshgeo`.** `scrubOutbound` drops `__parts` from object JSON; no new wire path for parts without a security review. (`userDataKeys.js`)
- **A request can be on the `ALWAYS_ALLOWED` floor; its reply is content and stays gateable.** (`gettriggers`, `getnodes`)

## Protocol version
- **Check the dial's `proto` in `handleConnection` before any whitelist, approval card or wiring.** A mismatch gets a refusal dial and never a data channel; an unreadable proto is refused. Refused peers get no reconnect window and no redial. (`wireProto.js`; suite `wire-proto`, unit `wireProto`)
- **Bump `WIRE_PROTO` only for a meaning change.** Anything additive is a `caps` flag or an optional field, absent meaning the old behaviour.
- **Only `protoAsked(peer)` (a waiting join or a link of ours) may latch the lasting "newer version" notice.** A stranger's dial must not be able to raise it.
- **Send join results through `sendJoinResult` with the right pool (`'user'`, `'auto'`, `'stranger'`).** The pools bound answers to unknown dialers.

## Invites and approval
- **Count invite mints in the mint log, never from live records, and refuse without minting.** `createInvite` returns `{refused}`. `inviteLimits.js` stays pure. (`mintVerdict`; suite `invite-limits`, unit `inviteLimits`)
- **A failed invite proof never raises an approval card.** `verifyInviteDial` counts it in `createJoinGate` and it lands in the one collapsed `failedInviteJoins` row, so real joiners keep their cards. Too many failures pause invite joins. (`inviteStore.js`, `FailedInviteJoins.svelte`)
- **A paused or too-fast join is refused as `'denied'` plus additive `why`.** An older joiner must still read a plain decline. (`joinWhyText`)
- **`requireApproval` overrides every automatic admit, a valid invite included.** A new admit path must check it. (see `permissions.md`)
- **`peerApproval.js` and `connectionState.js` stay store-only.** VR and `cloudApi` import them; a `peerHandler` import makes a cycle. `sessionHost` null means we host.

## Dialling and connection state
- **Guard every `peer.connect()` result.** It returns undefined when signaling is down; an unguarded dial throws and strands the request.
- **`leaveSession()` closes conns and never calls `peer.destroy()`.** The invite id must stay valid.
- **"Signaling is up" is `peer.open`, never `peer.id`.** `peerDrop.keepPeerId` keeps the id readable through a drop on purpose, because own avatar, locks, roles and `atscene` read it. (suite `net-drop`)
- **"Connected" derives from `$peers.openedPeers`, never `userdata.length`.** Dialling puts the target in the roster before approval, so a length check shows a phantom peer.
- **Keep both halves of the connect dance.** An open inbound conn is adopted as the send channel when the outgoing one is dead, and outgoing conns are wired with `wireData` too, because the remote may answer over either.
- **Never emit an ICE server with a partial TURN credential.** `iceServers()` drops the entry and keeps STUN: Chromium throws on `credential: ''` and no data channel ever opens while signaling still looks healthy. (`peerServer.js`)
- **Hide my IP sets `iceTransportPolicy: 'relay'` on the live Peer's `options.config`, never in `resolvePeerOptions`,** where a `config` would replace PeerJS's defaults. Fail closed: with no relay server the dial fails with a message, never a direct try. (`hideMyIp.js`; suite `hide-my-ip`)

## Locks
- **`lockedObjects` holds remote rows only; own holds are `lockHeld.myLocks`.** A `lock` carries the whole held set, and both sides let go and re-state at the top of a healing `sendHandshake`.
- **A lock tie goes to the earlier `at`, then the lower peer id.** Every peer must reach the same verdict.
- **Only the host (an admin under roles) writes the room lock mode.** `lockmode` is latest-wins by `at`. In `edit` mode the claim precedes the edit on the same ordered conn. (`lockMode.js`; suite `lock-mode`)

## Sync leaves
- **The handshake must ask `gettriggers`, ahead of `getnodes`.** Every stateful flow node derives from the trigger log and nodesync compares only the graph, so a joiner would see collected objects back. (`triggerSync.js`; suite `trigger-log-sync`)
- **Arriving trigger history fires nothing.** Use the shared `staleTrigger` cutoff (`triggerHistoryAt`); `actionSeenAt` alone is wrong for a peer that loaded the scene before dialling. The reply is pruned to nodes that still exist, and there is no disconnect cleanup (the log is keyed by node). (`flowRuntime.js`)
- **A peer's look is presence: drop it at every disconnect path (`dropPeerLook`).** The quality governor still applies while watching. (`lookPresence.js`)
- **A latest-wins stamp is monotonic per key: bump past the previous stamp and refuse only a strictly older document.** Several writes share one `Date.now()`, and on an ordered conn an equal stamp arrived later. (`shaderGraph.js`)
- **A per-object document can arrive before its object: reconcile off `objectsGroup`.** The small reply wins the handshake race and nothing retries. (`reconcileShaderGraphs`)
- **Export for a peer with `{onlyVisible: false}` as the fourth argument of `GLTFExporter.parse()`.** Constructor options are discarded, and the default turns a local hide into a delete for late joiners. (`commandsHandler.svelte.js`)

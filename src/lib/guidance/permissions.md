# permissions: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Viewer object permissions
Files: `src/lib/objectPermissions.js:105` (`canEditObject`), `src/lib/objectPermissions.js:133` (`gateCreationBroadcast`), `src/lib/objectActions.js:268` (`applySelectionSet`), `src/components/menu/LocalObjects.svelte`
- `objectPermissions.js` is store-only and active only when a roles plugin publishes `rolesInfo`; the OSS build is byte-unchanged.
- `canEditObject`: a viewer edits only their own `__localOnly` objects. Also here: `markLocalOnly` / `clearLocalOnly`, `gateCreationBroadcast`, `isViewer`.
- Gizmo gate in `objectActions.applySelectionSet`: a viewer can select and inspect but not attach the transform gizmo to shared objects.
- `PeerConnection.send` runs `gateCreationBroadcast`: a viewer's object-creation broadcasts (`create`/`light`/`group`/`object`/`objectfile`/`duplicate`) mark the object `__localOnly` and skip the send (peers drop them anyway). The `sendObject` handshake filters `__localOnly`.
- The `__localOnly` marker rides toJSON / GLTF extras like the `__uuid` marker.
- `LocalObjects.svelte` is a "Local objects" list section that renders through the same recursive `Objects.svelte` tree (groups + drag). The `showLocalObjects` store is off by default, has a toggle under the object-list filter cog, and turns on automatically via `markLocalOnly`.
- Share / Share-all broadcast toJSON and clear the flag. Drop-to-local = a viewer's local copy / an editor's delete-for-peers. `Objects.svelte` shows a local badge + Share.

## A viewer plays the host's game (play guest gate)
Files: `src/lib/playGuestGate.js:164` (`createPlayGuestGate(world)`), `src/lib/playGuestGate.js:27` (`KIT_VERDICTS`), `src/lib/playGuest.js:6`, `src/lib/playGuestTypes.js`, `src/lib/cloudHooks.js:240` (`setPlayGuestPolicy`), `src/lib/peerRateGate.js:76` (`chargePlayGuest`)
- `playGuestGate.js` is pure (verdict tables + `createPlayGuestGate(world)`); `playGuest.js` is the wired half and the loader; `playGuestTypes.js` is a leaf; cloudHooks has `setPlayGuestPolicy` / `playGuestPolicyInstalled`.
- A receiver that is itself in Play, and only then, passes a message the role gate refused from a play guest (a peer the roles plugin's policy names as a viewer) to the gate. No plugin = nothing changes. `peerHandler` calls `admitPlayGuest`, `playGuestPose` and `playGuestLeave`.
- Two things pass, each checked on the receiver's own world and rebuilt:
  - `kitreq` pickups.collect: the pickup is registered here, the sender's avatar is within its radius + 1.5 m, pose younger than 2 s. Rebuilt as `collect [id]` credited to the connection's peer id.
  - `nodetrigger` for an On Enter / On Exit node: exactly that type, not per-player, `other` is the player marker, avatar inside the sensor's box + 1.5 m, stamp inside this Play, within 5 s, newer than the last admitted. Rebuilt as `{id, t, other, obj}`.
- There is no default-allow path: `KIT_VERDICTS` / `NODE_VERDICTS` classify every kit piece, op and trigger node type; the unit table fails on an unclassified one, so a new piece adds its row.
- Charge the peer's edit bucket before the geometry check (`peerRateGate.chargePlayGuest`; the Normal bucket when limits are off).
- A contact refused only for distance waits at most 400 ms, 4 per peer, and is re-checked on that peer's next pose. Stop closes the gate.
- Effects live only in play state; no new wire type or field. Not counted: an On Exit with no admitted On Enter, per-player zones, clicks. No AI tool change.
- Test traps: the e2e suite needs a roles plugin build (`E2E_LANE_PLUGIN=<cloud checkout>/client-plugin/dist/cloud-plugin.js`), else a red `FAIL SECTION NOT RUN` (`h.sectionNotRun`; listed skipped in `battery.json`). At about 2 fps a pose trailing a contact by over 400 ms is not counted (use a pc slot).
- Suites: vitest `playGuestGate`, `playGuestSeam`, `peerRateGate`; e2e `play-viewer-plays` (host, viewer, a third editor).

## Blocking a guest and Require approval
Files: `src/lib/peerModeration.js:51` (`blockToast`), `src/lib/peerModeration.js:21` (`requireApproval`), `src/lib/peerModeration.js:163` (`removePeer`)
- A session block holds a peer id and a guest returns with a new one. So blocking a guest (we host; `roomAccess.isGuest() !== false`) offers "Require approval to join" in the block toast.
- `requireApproval` is a session flag on the host (reset with the block list; a Settings > Connection row). It turns every automatic admit, a working invite included, into the approval card.
- The toast also offers the plugin's "Signed-in people only" (`cloudApi.setRoomAccess`, see OPEN-CORE.md).
- cloudApi `removePeer(peerId, {block})` is the seam the cloud's account block list enforces through.
- Suite `block-guest-fix`. Invite limits and failed-proof handling: see network.md, "Invite limits".

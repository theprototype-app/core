---
paths:
  - "src/lib/objectPermissions.js"
  - "src/lib/playGuest*.js"
  - "src/lib/peerModeration*.js"
  - "src/components/menu/LocalObjects.svelte"
---
# Permissions: rules

Viewer object permissions, the play guest gate, and blocking. All of it is inert unless a roles plugin publishes `rolesInfo`; without one the build behaves exactly as before.

## Viewer object permissions
- **Never trust a viewer's bytes: enforce on both sides.** Send side: `gateCreationBroadcast` in `PeerConnection.send` marks a viewer's created object `__localOnly` and skips the send, and the `sendObject` handshake filters `__localOnly`. Receive side: peers drop gated types through `canApply`. Keep both. (`objectPermissions.js`)
- **A new object-creation message type joins the `gateCreationBroadcast` list.** Today: `create`, `light`, `group`, `object`, `objectfile`, `duplicate`.
- **A viewer edits only their own `__localOnly` objects (`canEditObject`).** The gizmo gate in `objectActions.applySelectionSet` lets a viewer select and inspect a shared object but not attach the transform gizmo; a new edit entry point must ask `canEditObject` too.
- **`__localOnly` rides toJSON / GLTF extras like `__uuid`.** Only Share / Share all clear it, and they broadcast the object's toJSON at that moment.
- **Keep `objectPermissions.js` store-only and inert without `rolesInfo`.** The open-source build must stay unchanged.

## Play guest gate
- **A refused message from a play guest gets a second look only while the receiver itself is in Play, and only through `admitPlayGuest`.** No plugin policy, or not in Play: nothing changes. (`playGuest.js`, `cloudHooks.js`: `setPlayGuestPolicy`)
- **There is no default-allow path.** `KIT_VERDICTS` / `NODE_VERDICTS` classify every kit piece, op and trigger node type, and the unit table fails on an unclassified one: a new piece or trigger node adds its row. (`playGuestGate.js`; unit `playGuestGate`)
- **Check every admitted contact against the receiver's own world and rebuild the message from allow-listed fields.** Never forward the guest's message: position, radius, pose age and stamp order are judged here, and the rebuilt message is credited to the connection's peer id and still passes every later gate.
- **Charge the peer's edit bucket before the geometry check.** A refusal must cost the sender too. (`peerRateGate.js`: `chargePlayGuest`; unit `peerRateGate`)
- **Admitted effects live only in play state.** No new wire type or field, and Stop closes the gate (`playGuestLeave` on disconnect).
- **Keep `playGuestGate.js` pure and `playGuestTypes.js` a leaf.** `playGuest.js` is the wired half and the loader. (unit `playGuestSeam`)
- **The e2e suite `play-viewer-plays` needs a roles plugin build (`E2E_LANE_PLUGIN`).** Without it the suite reports `FAIL SECTION NOT RUN` by design; do not read that as a pass or as a product red.

## Blocking and approval
- **Blocking a guest while hosting offers "Require approval to join" in the block toast.** Keep the offer. (`peerModeration.js`: `blockToast`; suite `block-guest-fix`)
- **`requireApproval` turns every automatic admit, a working invite included, into the approval card.** It is a host session flag, reset with the block list; any new admit path must check it.
- **Remove and block go through `removePeer(peerId, {block})`.** It is the seam the cloud's account block list enforces through; do not add a second removal path.

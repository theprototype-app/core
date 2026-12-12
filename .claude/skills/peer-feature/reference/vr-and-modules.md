# VR panels and the module side of a replicated feature

Reference for the `peer-feature` skill. Grep the bold rule or the symbol; do not read the whole file.
Module rules in full: `src/lib/sdk/CLAUDE.md` and `MODULES.md`.

## Adding a VR panel (the follower-window pattern)

Copy an existing panel in `src/components/play/` (`VRSettingsPanel`, `VRChatPanel`):

1. A Svelte component with named control meshes `vr<x>-*` that publishes its THREE group to a
   writable and poses through `applyWindowPose(group, '<id>', anchor)`, so grip-grab and persisted
   offsets apply.
2. **Resolve the menu-hand controller with `controllerIndexFor($vrMenuHand)`,** never a raw
   `inputSources` index.
3. A `raycast<X>(index)` (`src/lib/vr/panels.js`) that returns `'<x>:action'`, and a `'<x>:'`
   namespace branch in `executeVRMenuAction`.
4. **Mutual exclusion with the sibling menu-hand panels:** each opener closes the others, and the
   menu-open handler closes yours.
5. Add the panel's open store to the teleport and snap-turn modal gate, with a hover and stick block.
6. Register the window id in `windowGroupFor` / `windowHitAt`, and route the trigger in
   `Scene.svelte` `onXRSelect`.
7. Text input goes through `openVRKeyboard({title, initial, onCommit})`: the keyboard is modal on
   top of every panel.

## Modules: extend the SDK, do not fork it

- A module is `src/modules/<id>/module.js` with a default export
  `{id, name, version, description, register(api)}`; core modules are listed in
  `src/modules/index.js` (`coreModules`).
- **A user module is self-contained:** no imports; it uses `api.THREE` and `api.assetUrl`.
- **A new `api.register*` surface adds its disposal in the same edit.** User modules install,
  update, disable and dev-reload live: every register records an undo thunk and
  `deactivateModule(id)` runs the journal in reverse, so a missing disposal leaks on reload.
- **New api surface reaches app libs through primed dynamic imports.** A static edge closes a cycle
  back into history and crashes the prerender.

## What on the api replicates

Replicated (each uses the editor's own replicated path):

```js
const [uuid] = await api.create('/create Box 1 1 1', { at: [x, y, z] });
api.moveObject(uuid, { pos, rot, scale });
api.physics.set(uuid, { mode: 'dynamic', mass: 30 });
api.physics.createJoint('revolute', a, b, 'x', { vel: 0, maxForce: 120 });
api.fireObjectClick(uuid);               // pulses On Click flow nodes
api.send(payload); api.onMessage(fn);    // namespaced {type:'module', moduleId}
api.registerStateSync({ getState, applyState });   // late joiners
api.registerPrimitive(name, builder, entry);       // a replicated /create <Name>
api.registerNodeDefs(defs);              // land in the replicated custom node defs
```

Local by design, never replicated:

```js
api.flyTo(pos, lookAt); api.followCam(uuid); api.playSound('pluck', pos);
api.haptic(0.6, 60, 'right'); api.input(); api.pointerRay();
api.claimInput('keys');                  // pauses this peer's own consumers: always release
api.possess(uuid, { camera: 'first' });  // possessing is selecting, which is the lock
```

## Rules for a module that replicates

- **A peer's module never moves another peer's camera.** `flyTo`, `followCam` and `playSound` are
  local; if peers should agree, send your own op and let each peer act on it.
- **Physics mutations are initiator-only.** `applyImpulse` and `setJointMotor` act on the peer where
  `api.physics.isInitiator()` is true: forward inputs to it (see "Sync model references" in
  `state-kinds.md`).
- **A module kind that peers must agree on derives from the replicated object name,** never from
  locally set `userData`.
- **`userData.play` is a public contract.** Publish `{grid, width, height, minX, minY, rooms,
  floorValue}` on a scene-root group and `dungeonPlay.js` gives play-mode collision, seeded spawns
  and the minimap.
- **Module viewport content is a scene-root group rebuilt from state.** Prefer storing module state
  in nodes or objects, which already sync, over a side channel.
- **`registerNodeDefs` seeds absent-only** (`mod-<moduleId>-<key>`), so a person's edits to a
  shipped node survive a reload.
- **A drag in a module:** click to pick, follow `pointerRay()` in a frame task with throttled
  preview messages, then one authoritative move on drop.
- **A lockstep game needs no win message.** With seeded content and replicated moves every peer
  computes the same result.
- **`possessModes` is a capability probe.** An unknown camera value degrades silently.
- **Script nodes run as a pure function of `(object, base, data, time)` on each peer.** `data.code`
  replicates like any node data; never stream script outputs.
- **Module versions are advisory.** Peers exchange `[{id, version}]` on connect and show a toast on
  a mismatch; replication still assumes the same code on both sides.

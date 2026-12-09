# VR panels and the Module SDK side of a replicated feature

Reference for the `peer-feature` skill: read the part you need (grep the bold rule or the symbol), not the whole file. Older notes say `window.__stores` and the App.svelte hook: read that as the test facade `window.__tp.test.v1` and one row in `src/lib/debugHooks.js`.

## Adding a VR panel (the follower-window pattern)

Copy VRSettingsPanel/VRPropertiesPanel/VRChatPanel: (a) a Svelte component with named
control meshes `vr<x>-*` that publishes its THREE group to a `vr<X>Group` writable and
poses through `applyWindowPose(group, '<id>', anchor)` (menuPoseFromController + optional
LIFT) so the 111 grip-grab + persisted offsets apply — the pose task must resolve the
menu-hand controller via `controllerIndexFor($vrMenuHand)`, never a raw `inputSources`
index (194); (b) a `raycast<X>(index)` in vrControls
returning `'<x>:action'`; (c) a `'<x>:'` namespace branch in `executeVRMenuAction`;
(d) mutual exclusion with the sibling menu-hand panels (each opener closes the others,
the B/Y menu-open handler closes yours); (e) add `!get(vr<X>Open)` to the
teleport/snap-turn modal gate + a hover/stick block; (f) register the window id in
`windowGroupFor`/`windowHitAt`; (g) route the trigger in Scene.svelte's `onXRSelect`.
Text input goes through `openVRKeyboard({title, initial, onCommit})` — the keyboard is
modal on top of every panel.

## Modules (SDK is implemented — extend it, don't fork)

`src/modules/<id>/module.js` default-exports `{id, name, version, description,
register(api)}`; core list in `src/modules/index.js` (`coreModules`); the manager
enables/disables. **17-A: USER modules install/update/disable/remove and
dev-reload LIVE** (a per-module teardown journal + `deactivateModule`); CORE
modules still need a reload to disable. User modules install from zip/URL or the
manager's **Browse** gallery (`moduleGallery.js` off the modules repo's
index.json) and must be self-contained (no imports; `api.THREE`,
`api.assetUrl`). Core keeps only hello/button/pong/vrsleeve — dungeon, piano,
avatar, essentials and car live in `theprototype-app/modules`. Full guide:
`MODULES.md` (committed) + the docs site.

## Module SDK — the world api (17-A)

A module no longer has to reach into app internals to build shared content.
Everything below is on the `api` object; the first group REPLICATES, the second
is deliberately per-viewer:

```js
const [uuid] = await api.create('/create Box 1 1 1');   // the replicated /create
await api.create('/create Box 1 1 1', { at: [x, y, z] });
api.moveObject(uuid, { pos, rot, scale });              // the editor's replicated move
api.physics.set(uuid, { mode: 'dynamic', mass: 30 });   // setPhysicsFor write path
api.physics.createJoint('revolute', a, b, 'x', { vel: 0, maxForce: 120 });
api.physics.running();  api.isPlaying();  api.peerIds();
api.fireObjectClick(uuid);   // pulse On Click flow nodes (replicated nodetrigger)

api.flyTo(pos, lookAt);  api.playSound('pluck', pos);   // LOCAL — never replicated
api.followCam(uuid) / api.stopFollowCam();
api.isVR();  api.vrHand('left');  api.haptic(0.6, 60, 'right');
api.possess(uuid, { camera: 'first', eyeHeight: 1.7, mouseLook: true });
api.possessModes;   // capability probe — an unknown camera value degrades silently
```

Rules that fall out of it:

- **A peer's module must never move another peer's camera.** flyTo/followCam/
  playSound are local by design; if peers should agree, broadcast your own op.
- New api surface reaches app libs through **primed dynamic imports** in
  moduleSDK (addObjects/joints/objectActions/pingAudio join inputRuntime/physics/
  possess/vrControls) — a static edge closes a cycle back into history and
  TDZ-crashes the vite-dev SSR pass.
- **`userData.play` is a PUBLIC contract**, not dungeon-private: publish
  `{grid, width, height, minX, minY, rooms, floorValue}` on a scene-root group
  and core's `dungeonPlay.js` gives you play-mode collision, seed-deterministic
  spawns and the minimap for free.
- User modules **install, update, disable, remove and dev-reload LIVE**: every
  `api.register*` records an undo thunk and `deactivateModule(id)` runs the
  journal in reverse. If you add a register* surface, **add its disposal in the
  same edit** or a dev reload leaks it.

api surface: `registerNodeGroup(group, components?)` (items with `params` render via
the generic AnimationNode), `registerEffect(type, fn(object, base, data, time))`
(base-managed, runs on edge → Object Selector), `registerPrimitive(name, builder,
entry)` (replicated `/create <Name>`), `registerClickHandler(fn(hitObject) => bool)`
(desktop + VR trigger), `registerInteractiveGroup(name)`, `registerFrameTask(fn(time))`,
`send(payload)`/`onMessage(fn)` (namespaced `{type:'module', moduleId}`),
`registerStateSync({getState, applyState})` (late joiners), `registerMenu(label, fn)`
(renders on the module's manager card), `registerVRMenuEntry({id, group, label,
action, closes})` (VR radial sector), accessors `scene() objectsGroup() peerId()
toast() now() THREE assetUrl(path) selectedUuid()`. #12 additions (reached via PRIMED
dynamic imports in moduleSDK — static edges close TDZ cycles): **input** —
`registerBindings` (Settings ▸ Shortcuts listing), `input()` snapshot
`{codes:Set, axes, vrButtons}`, `onInput(fn)`, `claimInput/releaseInput('keys'|
'locomotion')` (pauses the host's OWN consumers, LOCAL, always release); **physics**
— `api.physics.{isInitiator, applyImpulse, setJointMotor, joints()}` (mutations
initiator-only — forward inputs, see the authoritative car recipe above);
**possess** — `possess(uuid, {camera:'chase'|'orbit'|'none'})`/`releasePossess()`
(possessing = selecting = the lock; ONE undo per ride). #13 additions:
**registerNodeDefs(defs)** — code-editable nodes shipped with the module (land in
the replicated customNodeDefs as `mod-<moduleId>-<key>`, NodeDesigner-editable,
ABSENT-ONLY seeding so user edits survive reloads); **pointerRay()** — a FRESH
world-space Raycaster for wherever the user points (desktop mouse / VR pointer
hand); drag recipe: click to pick → follow pointerRay() in a frame task → click to
drop. A module KIND peers must agree on derives from the replicated object NAME
(car's 'Carbody'), never locally-set userData. Worked examples:
`src/modules/essentials/` (interactables), `src/modules/car/` (physics + input +
claims), and in the SEPARATE `theprototype-app/modules` repo: `flow-toolkit`
(registerNodeDefs) + **`untangle`** (a full GAME: seed-deterministic solvable
puzzles — determinism IS the netcode, pointerRay drag with throttled `drag`
previews + one authoritative `move`, LOCKSTEP win/level advance with NO win message
because every peer computes the same result, self-synthesized WebAudio).

Version trust: peers exchange `[{id, version}]` on connect and toast on mismatch
(advisory). Module viewport content = scene-root group rebuilt from state (see rule 5);
prefer storing module state in nodes/objects (sync already done) over side-channels.

**Script/code nodes** exist (`scriptRuntime`, Script node + replicated custom node
defs via `customNodes` + `getnodedefs` handshake): `data.code` replicates like any
node data; execution is a deterministic pure function of `(object, base, data, time)`
per peer — never stream script outputs; errors badge the node and toast once.


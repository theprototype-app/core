# src/modules: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Module notes from core
Files: `src/modules/vrsleeve/module.js`
- `vrsleeve` packages the VR sleeve; its rules are in `src/lib/vr/CLAUDE.md`, "VR sleeve". VR feature modules use the generic hook registries there, never edits to vrControls.
- A module cannot add object-menu entries today (`registerMenu` is a sidebar button) and there is no `api.commitGeometry`; an installable module cannot import core. The race module owns lap logic for that reason (see src/lib/guidance/scene-objects.md, "Flatten: terrain carve and spline drape").

## Core modules and the list they register in
Files: `src/modules/index.js:24` (`coreModules`), `src/modules/vrsleeve/module.js:18` (`register`), `src/modules/pong/module.js:3` (`globalCamera`), `src/lib/vr/vrSleeve.js`
- `src/modules/` holds the core modules, and `index.js` exports the `coreModules` list. hello is the smallest complete example, button shows a custom Svelte node UI, pong is a game, vrsleeve is a thin shell over `$lib/vr/vrSleeve`.
- vrsleeve is local only: its register() just wires the vrControls hook registries, so disabling the module removes the sleeve entirely.
- The manager enables and disables modules live in both directions. Core modules must unload as completely as user ones.
- piano, avatar, essentials, car and dungeon are not core: they live in `theprototype-app/modules`, installable from the manager's Browse tab, as the flagship gallery entries. Why: they were pure demo content. Do not add demo content back to core.
- The SDK carries what those modules needed: `api.create`, `moveObject`, `physics.set`, `physics.createJoint`, `isPlaying`, `physics.running`, `followCam`, `peerIds`, `flyTo`, `playSound`. A module that needs more gets an SDK addition, not a core import.
- pong stays core only because it still reads `globalCamera` and `userdata` directly.

## The dungeon play layer stays in core, fed by a public contract
Files: `src/lib/dungeonPlay.js:2` (`userData.play` consumer), `src/components/play/DungeonMinimap.svelte`, `src/components/play/PointerLockControls.svelte`, `src/components/play/VRControls.svelte`
- The dungeon's play layer stays in core: `$lib/dungeonPlay`, DungeonMinimap, and the spawn and collision code in PointerLockControls and VRControls.
- The dungeon module only publishes `userData.play` = {grid,width,height,minX,minY,rooms,floorValue}, and core consumes it.
- `userData.play` is a public contract that any module may publish. Do not change its fields without treating it as SDK surface.

## The modules manager's User tab label grows a count
Files: `tests/helpers.cjs` (modules repo)
- After an install it reads "User (1)", so an `exact: true` locator hangs on a second install: match `/^User/` (the shared `tests/helpers.cjs` does). Four flights (door-keypad, sabers, template-install, tutorial-room) keep their own exact locator and time out on the second open.

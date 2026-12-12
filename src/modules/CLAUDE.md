# Core modules: rules

The modules shipped inside the app; `index.js` exports the `coreModules` list.

## What belongs here
- **Do not add demo content to core.** Demo modules live in the separate modules repo and install from the manager's Browse tab. `hello` is the smallest complete example and `button` shows a custom Svelte node UI.
- **A module that needs more gets an SDK addition, not a core import.** An installable module cannot import core, cannot add object-menu entries (`registerMenu` is a sidebar button) and has no geometry commit call. `pong` is core only because it reads `globalCamera` and `userdata` directly: do not copy that. (`src/lib/sdk/ui.js`: `registerMenu`)
- **A core module unloads as completely as a user module.** The manager enables and disables modules live in both directions. `vrsleeve` only wires the hook registries in `src/lib/vr/hooks.js` from its `register()`, so disabling it removes the sleeve entirely. (`vrsleeve/module.js`: `register`)

## The play contract
- **Treat `userData.play` as SDK surface.** A module publishes `{grid, width, height, minX, minY, rooms, floorValue}` on its group and core consumes it (minimap, spawn and collision in the play controls). Any module may publish it, so do not change its fields. (`src/lib/dungeonPlay.js`, `src/components/play/DungeonMinimap.svelte`)

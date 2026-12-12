---
paths:
  - "src/lib/gameState.js"
  - "src/lib/gameSync.js"
  - "src/lib/gamePresence.js"
  - "src/lib/gameShell*.js"
  - "src/lib/gameSettings.js"
  - "src/lib/gameStorage.js"
  - "src/lib/gamepadPrefs.js"
  - "src/lib/peerVars.js"
  - "src/lib/playMode.js"
  - "src/lib/playStart.js"
  - "src/lib/playHere.js"
  - "src/lib/playCursor.js"
  - "src/lib/playReach.js"
  - "src/lib/playInteract.js"
  - "src/lib/playJoins.js"
  - "src/lib/walkPath.js"
  - "src/lib/charController.js"
  - "src/lib/cameraPreview.js"
  - "src/lib/play/playNotices.js"
  - "src/components/play/PointerLockControls.svelte"
  - "src/components/play/PlayNotices.svelte"
  - "src/components/play/EmbedChrome.svelte"
  - "src/components/hud/GameShellMenu.svelte"
  - "src/components/hud/GameChip.svelte"
  - "src/modules/towers/*.js"
---
# Game: rules

The game shell, Play mode, pause, presence, per-player state, gamepad and Play notices. Levels, scenes and projects: `game-levels.md`. Headsets: `games-in-vr.md`.

## Shell state and camera
- **Keep the game snapshot null while pristine.** An ordinary save must stay byte-unchanged. (`gameState.js`)
- **Replicate game data, decide the camera locally.** The press already replicates, so every peer calls `startCameraPreview` itself; never force a viewpoint over the wire. A late joiner saw no transition: `syncGameCameraNow` is its one-shot. (`flowRuntime.js`)
- **Set a latch that guards an idempotent call on success, never on intent.** `startCameraPreview` refuses when the marker object is not there yet (state arrives before the scene); a latch stamped up front makes that failure permanent while every store reads correct. (`cameraPreview.js`)
- **A per-camera feature works only while that camera is active.** `cameraPreview.uuid` is null in Play unless a `setcamera` node put the player there; a node that targets a per-camera document says so on its card, or it looks like a dead wire.
- **A scene is a game only when a HUD screen has `showWhile` set.** A `hudbutton` to `setgamestate` wiring alone does not count. (`hudDocs.js`: `isGameHud`)

## Play, pointer and input
- **Treat `isLocked` as three states: `null` editor, `true` playing, `false` just exited.** "Not playing" is `!== true`; `=== false` is transient and turns back to `null`. (`sceneStore.js`, `playMode.js`)
- **`playPointerFree` has one writer, HudLayer.** The lock is released without the exit path, and the camera follows `$isLocked` through one `$effect` because `pointerlockchange` handling never runs on a menu-substate exit. (`PointerLockControls.svelte`)
- **Zero the move state on menu open and gate the key listener itself.** Input claims gate the task, not the listener, so a held W resumes the instant a menu closes.
- **Never re-lock the pointer from an Escape press.** Escape is not an activation-triggering event, so the browser may refuse; a game offers a Resume button.
- **Keep new input behind the same claims and `playPointerFree` gates as keyboard and mouse.** A gamepad axis is a local value: peers read 0. (`gamepadPrefs.js`, `inputRuntime.js`: `inputClaims`)
- **`charControl` null means the built-in walk, byte-identical.** That is the parity contract; the walker uses the rapier character controller capsule, never a scene collider. (`charController.js`)
- **Ask `playCursor.js` where the player aims.** `playAimNdc()` is the cursor in free-cursor play and the crosshair otherwise. `play.cursor` is omitted at the `locked` default so saves stay byte-identical, and in free-cursor play only viewport presses are world gestures (not a HUD button, toast or close button).
- **Measure grab reach from the body segment, feet to eye, never the eye alone.** A crate at the feet is far from the eye. Suite `play-reach-jump`. (`playReach.js`)
- **Start Play through `playStart.ordinaryStart` and `playHere.playFrom`.** They hook into `requestPlay` by `registerEditorStart` (`opts.asIs` skips it); read start points only through `playHere.startPoints()` / `isStartPointObject`.
- **Read the embed flag once, at module evaluation.** The cloud plugin clears the query later. There is no separate viewer build: an embed is the app with `?embed=1`. Suite `embed-boot`. (`playMode.js`: `embedMode`)
- **A per-frame touch or proximity test reads a `walkReader()` path, not the end position.** One long frame moves the player metres, past a small pickup or a door sensor. The walk notes its move after collision (`noteWalk`); a teleport is not a walk move and crosses nothing. Unit `walkSweep`.

## Shared rules: pause, presence, rounds
- **Pause is shared; do not add a per-peer pause.** The world is one simulation. Physics and flow effects hold while flow, HUD and game nodes keep ticking so menus work; `gameElapsed` excludes pause spans. The shell's pause menu is local and pauses nothing.
- **Send `playmode` only while playing.** Absent means editor, which keeps older peers unaffected. (`gamePresence.js`)
- **Only the host (`sessionHost === null`) writes the abandon reset.** It keeps one forward-only `lastPlayingAt`; solo, leaving resets at once.
- **`roundCutoff()` has a pull rule and a push rule.** Reads honour Infinity (a `perRound` latch reads un-set in menu or over); `applyNodeTrigger`'s re-arm and parity-zero act on a finite cutoff only. So a Round-over screen reads stored values: Store Value `max`, plus a `set` 0 on round start, because a sensor re-firing after the round writes 0.
- **Drop a `whilePlaying` Visibility node from the effect set outside a round.** The restore loop then hands the object back, so manual visibility wins. (`flowRuntime.js`)
- **Never source a respawn Delay from the Once it re-arms.** Rearm deletes the entry that Delay derives its moment from; source it from the click.
- **Route every new fire site through `replicatesPulse`.** That one gate is what keeps a `perPlayer` chain in this peer's log only. (`flowRuntime.js`)
- **Only the owner writes its `peervars` row.** One writer per row is immune to the shared-add race. A row drops on disconnect only (it survives Esc) and has no automatic round reset: a game zeroes it from On Game State. (`peerVars.js`)
- **Give every game template its own storage key.** Store Value keys are `tp:scene:<scene name or 'untitled'>:<key>` and a Games-tab load is unnamed, so generic keys collide. Module storage is local: never replicated or saved. (`gameStorage.js`)

## Menus and notices
- **A recipe acts on `selectedObjects`, never `selectionUuids()`.** The sticky-primary fallback would offer it over an empty viewport. Do not add a `Game` submenu to the object menu: the app is not only for games. (`Nodes.svelte`)
- **A join request must be answerable in Play in any scene.** Without a game menu the host gets a short one, and `shellJoinsOnly()` stays true while it is open so answering the last card does not strand the pointer. Answering is the person's press, never the AI's. The Toasts card is hidden in Play: tests read the Join requests page. Suite `play-join-answer-reachable`. (`gameShell.js`, `playJoins.js`)
- **A toast the player must see passes `{ play: '<icon>' }`, with the app's own words only.** The set is pinned by unit `playNotices`. Never an editor hint, offer or update note. (`appStore.js`: `showToast`)
- **Keep the Play notice code static, with no debugHooks row.** A lazy chunk or an `import()` of boot code adds build files at the file ceiling. (`play/playNotices.js`)
- **Third-party words go through `appStore.apiToast(source)`, never `showToast`.** Their source line cannot be forged; a new entry point hands out `apiToast`. Suites `play-notices-api`, `editor-notices-api`.

## Towers module
- **HUD presses carry no presser: every peer watches the stamps, only the authority acts.** First sight of a stamp, or an age over `FRESH_PRESS`, is history, not a press. (`towers/module.js`)
- **A module effect's `base` is `{pos, rot, scale}` as plain arrays.** Reading `base.rotation` throws every frame, silently. (`towerswobble`)

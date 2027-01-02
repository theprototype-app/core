<script lang="ts">
    import { onDestroy, untrack } from 'svelte'
    import { get } from 'svelte/store'
    import { Euler, Camera, Vector3 } from 'three'
    import { useThrelte, useParent, useTask } from '@threlte/core'
    import { isLocked, playPointerFree, playerCam, editorCam, globalScene } from '../../stores/sceneStore'
    import { userdata, peers } from '../../stores/appStore'
    import { dungeonData, slideMove, spawnPointFor } from '$lib/dungeonPlay'
    import { resolvePlaySettings } from '$lib/playSettings'
    import { spawnDesktopPlayer, stepClearOfAvatars, notePlayBegan, respawnAfterFall } from '$lib/playSpawn'
    // 30 P3: free-cursor games never take the pointer — the real cursor aims
    import { playCursorFree } from '$lib/playCursor'
    // 31 K3: in a game, Escape (and any lock loss) opens the pause menu instead of leaving play
    import { shellMenu, shellMenuAvailable, openShellMenu, closeShellMenu } from '$lib/gameShell'
    import { lookTuning } from '$lib/gameSettings' // 92 (GC2): per-game look speed + invert
    import { playCode } from '$lib/playerAccess' // 53 (A6): the player's key remap
    import { inputClaims, getGamepadAxes } from '$lib/inputRuntime'
    import { gamepadPrefs, padSlot } from '$lib/gamepadPrefs'
    // 92-correct row 4: every built-in move is per SECOND (real time, not threlte's 0.1 s-clamped delta)
    import { makeRealClock, frameDistance } from '$lib/realStep'
    import { coarsePointer } from '$lib/inputDevice'
    // W4: the touch play controls. A phone had no input path here at all — no pointer
    // lock, no keyboard, no Escape — so the overlay publishes a virtual stick and a look
    // drag, and this component consumes them at the two places it already consumes the
    // pad and the mouse. No second movement pipeline: walk mode, the grounded pin, the
    // dungeon slide and both gates at the top of the task apply to a thumb for free.
    import {
      TOUCH_LOOK_RADIANS_PER_PX,
      touchMove,
      touchLookSpeed,
      drainTouchLook
    } from '$lib/touchControls'
    // 21-E6: the character controller as nodes. A NULL charControl means no
    // charcontroller node exists in any graph, and every branch below then falls
    // through to the code that was always here — that is the parity contract, which is
    // why these reads are guards rather than a rewrite of the movement code.
    import {
      charControl,
      playMoveSpeed,
      setPlayMoveSpeed,
      effectiveSpeed,
      setJumpRequested,
      walkFrame,
      driveFrame,
      walkerState,
      collideRigStep,
      pinFloorAt
    } from '$lib/charController'
    import { noteWalk } from '$lib/walkPath'
    import { setLocalFeet } from '$lib/avatars/avatarState'
    // 92-input GC4: third person / side-scroller / top-down. The rig stays the player; these only steer
    // (side + top: keys are world directions), stop the look (side + top) and take the wheel (zoom)
    import { playViewLooks, steerPlayMove, lockPlayPlane, playViewWheel, glidePlay } from '$lib/playViewSeam'

    const { renderer, camera, invalidate } = useThrelte()
    // 37 R23: a walking player's feet travel on the camera stream (avatarState.setLocalFeet)
    const feetProbe = new Vector3()
    /** mac-walk-sweep: where this frame's walk started and ended (world), for walkPath */
    const walkFrom = new Vector3()
    const walkTo = new Vector3()
    /** Player.svelte seats this camera in a group at y = 0.9 */
    const PLAYER_BASE_Y = 0.9
  
    const domElement = renderer.domElement
    const cameraParent = useParent()

    let { minPolarAngle, maxPolarAngle, pointerSpeed, moveSpeed } = $props()
    minPolarAngle = 0 // radians
    maxPolarAngle = Math.PI // radians
    pointerSpeed = 1.0    
    moveSpeed = .1
    
    /** wheel notch -> movement-speed RATIO (clamped 0.001..100 by setPlayMoveSpeed) */
    const SPEED_STEP = 1.12

    let moveState = { forward: 0, backward: 0, left: 0, right: 0, up: 0, down: 0 };

    const _euler = new Euler(0, 0, 0, 'YXZ')
    const _PI_2 = Math.PI / 2
    // 21-E5: pad look, radians PER SECOND at sensitivity 1. A stick is a RATE (unlike a
    // mouse delta, which is already a displacement), so it is delta-scaled below.
    const PAD_LOOK_RATE = 2.5
  
    if (!renderer) {
      throw new Error('Threlte Context missing: Is <PointerLockControls> a child of <Canvas>?')
    }
  
    const isCamera = (p: any): p is Camera => {
      return p.isCamera
    }
  
    if (!isCamera($cameraParent)) {
      throw new Error('Parent missing: <PointerLockControls> need to be a child of a <Camera>')
    }
  
    const onChange = () => {
      invalidate()
    }

    // W4: a touch-first device HAS NO POINTER TO LOCK. Chromium on Android answers
    // `requestPointerLock` with a refusal, which the W3 retry then re-asks nine times
    // over its 2.5s window before giving up with a console error — nine requests for a
    // capability the device does not have. The touch overlay is the input path there,
    // so every lock request stands down. Read ONCE: a device does not grow a mouse
    // mid-session, and matchMedia is unavailable during the SSR prerender.
    const touchFirst = coarsePointer()
    // A window with a pad of its own (two players side by side on one computer) never takes the mouse: the
    // lock is lost the moment somebody clicks the OTHER window, and a lost lock pauses or leaves the game.
    const noPointerLock = () => touchFirst || $padSlot > 0

    // W4: ONE place the yaw/pitch write lives. It was three near-identical copies (the
    // mouse, the pad in walk mode, the pad while flying) with the same clamp spelled
    // out each time; the touch look is the fourth consumer and the reason to fold them.
    // Callers own the RATE — a stick is radians per second, a drag is radians per pixel.
    const applyLook = (rig: any, dYaw: number, dPitch: number) => {
      _euler.setFromQuaternion(rig.quaternion)
      _euler.y -= dYaw
      _euler.x -= dPitch
      _euler.x = Math.max(_PI_2 - maxPolarAngle, Math.min(_PI_2 - minPolarAngle, _euler.x))
      rig.quaternion.setFromEuler(_euler)
    }
  
    // 21-E3: THE MENU SUBSTATE. Edge-triggered on purpose (a `wasFree` local), so the
    // play-entry effect below stays exactly as it was. Rising edge: zero the movement
    // state (or the W held when the menu opened resumes the instant it closes) and
    // release the lock PROGRAMMATICALLY - a programmatic exit carries no browser
    // cooldown, unlike Esc. Falling edge while still playing: re-lock. The keydown that
    // closed the menu is a real user gesture inside the transient-activation window;
    // where an engine still refuses (Firefox without a fresh gesture), the pointerdown
    // fallback below recaptures on the next canvas click.
    let wasFree = false
    $effect(() => {
      const free = $playPointerFree
      untrack(() => {
        if (free && !wasFree) {
          wasFree = true
          moveState = { forward: 0, backward: 0, left: 0, right: 0, up: 0, down: 0 }
          if (document.pointerLockElement === domElement) document.exitPointerLock()
        } else if (!free && wasFree) {
          wasFree = false
          // 31 K3: through the RETRY path — a menu closed by Escape (not an activation-
          // triggering key) straight after a user Esc is refused for ~1s, and a single
          // attempt left the player unlocked until their next click
          if (!noPointerLock() && !playCursorFree() && $isLocked === true && document.pointerLockElement !== domElement) requestLock(true)
        }
      })
    })

    // W3: THE LOCK RETRY. Chromium refuses `requestPointerLock` for roughly a second
    // after a USER-INITIATED Esc exit ("The user has exited the lock before this
    // request was completed"), so a play press made straight after Esc used to enter
    // play mode with no lock and no second attempt. playMode.js paid for that with a
    // flat 2s wall on the BUTTON, which charged every other exit path for a rule only
    // Esc is subject to; the refusal lives here, so the answer does too. Attempt
    // immediately, and on a refusal keep asking on a short beat until the engine
    // relents — a press right after Esc lands in ~1s worst case and instantly
    // otherwise.
    const LOCK_RETRY_STEP = 275
    const LOCK_RETRY_WINDOW = 2500
    let lockRetryTimer: any = null
    // The instant the CURRENT retry window closes, 0 when none is open. This is also
    // the OWNERSHIP FENCE for `onPointerlockError`, mirroring the `held` flag below:
    // an error is not addressed to anybody, so we only ever act on one that arrives
    // inside a window OUR OWN request opened — a module locking document.body and
    // being refused can never make this component ask for the canvas.
    let lockRetryUntil = 0

    function cancelLockRetry() {
      if (lockRetryTimer) clearTimeout(lockRetryTimer)
      lockRetryTimer = null
      lockRetryUntil = 0
    }

    function scheduleLockRetry() {
      if (lockRetryTimer || Date.now() >= lockRetryUntil) return
      lockRetryTimer = setTimeout(() => {
        lockRetryTimer = null
        requestLock(false)
      }, LOCK_RETRY_STEP)
    }

    /**
     * `first` OPENS the retry window; a retry rides the one already open. Store reads
     * go through `get` on purpose — this is called from the $isLocked effect, and an
     * auto-subscription to `$playPointerFree` in here would re-run that effect on every
     * menu toggle and re-request the lock the menu had just released.
     */
    function requestLock(first: boolean) {
      if (noPointerLock()) return cancelLockRetry()   // W4: nothing to lock on a touch device
      // 30 P3: a FREE-CURSOR game (`play.cursor: 'free'`) enters play without a lock: the
      // cursor stays visible and aims (playCursor.playAimNdc), movement keys still walk or
      // fly, and Escape still leaves — PLC's Escape branch already handles "no lock held"
      if (playCursorFree()) return cancelLockRetry()
      if (get(isLocked) !== true) return cancelLockRetry()
      if (get(playPointerFree)) return cancelLockRetry()   // 21-E3: the menu owns the pointer
      if (document.pointerLockElement === domElement) return cancelLockRetry()
      // a hidden tab cannot be granted a lock and asking is not free; the next press
      // opens a fresh window
      if (document.visibilityState === 'hidden') return cancelLockRetry()
      if (first) lockRetryUntil = Date.now() + LOCK_RETRY_WINDOW
      // BOTH failure signals, because both exist in the wild: modern Chromium returns a
      // PROMISE that rejects, the older signature returns undefined and only fires
      // `pointerlockerror` on the document. Handling one alone leaves half the engines
      // with the bug this fixes.
      const request: any = domElement.requestPointerLock({ unadjustedMovement: true })
      if (request?.catch) request.catch(() => scheduleLockRetry())
    }

    $effect(() => {
      if ($isLocked) {
        requestLock(true)
        // 21-E3: entering play with a menu ALREADY visible (a late joiner whose
        // showWhile-bound menu came with the state) - take the lock and let the menu
        // effect release it; the brief flicker is the honest order of events.
        // dungeon spawn (58.2): entering play with a dungeon present drops you
        // in your seed-deterministic room (peers take consecutive rooms).
        // untracked: the effect must only depend on $isLocked.
        untrack(() => {
          // 30b P4: a game's own spawn (the scene's play.spawn, or a module's api.setSpawn)
          // wins; the dungeon's per-peer rooms below are what a scene without one gets
          // (fix-play-link: the spawn itself lands clear of other players' avatars)
          if (spawnDesktopPlayer()) return notePlayBegan()
          const data = dungeonData($globalScene)
          // resolve the rig ONCE and mutate the object: `$cameraParent.position.x = v`
          // compiles to store_mutate -> cameraParent.set(), and useParent() is a
          // READ-ONLY store (no .set) — it threw "store.set is not a function"
          // and aborted the spawn, dropping everyone in the same room.
          const rig: any = $cameraParent
          if (data && rig) {
            const my = ($peers as any)?.peer?.id ?? 'me'
            const spawn = spawnPointFor(data, ($userdata ?? []).map((u: any) => u[0]), my)
            if (spawn) {
              rig.position.x = spawn.x
              rig.position.y = 0.8
              rig.position.z = spawn.z
            }
          }
          // fix-play-link: no spawn (a dungeon room, the saved camera): step clear of a player
          // already standing there — a joiner started inside the host's avatar head
          stepClearOfAvatars()
          notePlayBegan()
        })
      } else {
        // left play (or the transient on the way out) — nothing to keep asking for
        cancelLockRetry()
        held = false // a lock let go of after Play ended says nothing about the next Play
      }
    })

    /** 92-correct row 4: real seconds since the last frame (capped, see realStep.js) */
    const realClock = makeRealClock()
    useTask(
    (delta) => {
      const realDt = realClock(performance.now(), delta)

      // K-C: a module claimed the keys (possession) — WASD drives IT, not the camera
      if ($inputClaims.includes('keys')) return
      // 21-E3: the menu pause does NOT ride the claim - a text-only PAUSED screen has
      // no focusables, so nothing claims, and the pause must hold anyway.
      if ($playPointerFree) return

      // W4: THE TOUCH LOOK, applied here and not in the overlay so every camera write in
      // play mode stays in this component (and inherits its pitch clamp). A drag is a
      // DISPLACEMENT like a mouse move — radians per PIXEL, never delta-scaled the way a
      // stick is — and it is DRAINED rather than sampled, or the last swipe would keep
      // turning forever. Above the walk return, so it applies in both modes; the rig is
      // the same object either way.
      const lookRig: any = $cameraParent
      if (lookRig && $isLocked === true) {
        const look = drainTouchLook()
        if ((look.dx || look.dy) && playViewLooks()) {
          const rate = TOUCH_LOOK_RADIANS_PER_PX * pointerSpeed * $touchLookSpeed
          applyLook(lookRig, look.dx * rate, look.dy * rate)
          onChange()
        }
      }

      // 21-E6: what the graph declared, and the speed actually in force. With no
      // controller node `ctrl` is null and `speed` is this component's own moveSpeed,
      // so the whole block below is byte-for-byte the old behaviour.
      const ctrl = $charControl
      const speed = $playMoveSpeed ?? ctrl?.speed ?? moveSpeed

      // WALK: the node owns Y (gravity, jump, eye height) and resolves the horizontal
      // step against whatever ground tier can answer — including the dungeon raster,
      // so the slide below is its job too and this path returns early.
      //
      // MERGE NOTE (E5 x E6): the walk return sits ABOVE the stick mapping below, so
      // walk mode consumes the pad itself — the MOVE stick folds into the walkStep
      // input and the LOOK stick applies here, or a controller player could not walk
      // or look in the very mode built for them.
      if (ctrl?.mode === 'walk') {
        const walker: any = $cameraParent
        if (walker && $isLocked) {
          const prefs = $gamepadPrefs
          const pad = prefs.enabled ? getGamepadAxes() : { lx: 0, ly: 0, rx: 0, ry: 0 }
          // W4: the touch stick is a SECOND virtual pad — same -1..1 rate, same signs —
          // so it folds into the same two numbers rather than growing a third walk input.
          const touch = $touchMove
          const mX = (prefs.swapSticks ? pad.rx : pad.lx) || touch.x
          const mY = (prefs.swapSticks ? pad.ry : pad.ly) || touch.y
          // 92-input GC4: side / top turn the player to face its world direction and walk it forward
          const padWalkInput = steerPlayMove(walker, {
            forward: moveState.forward || (mY < -0.01 ? 1 : 0),
            backward: moveState.backward || (mY > 0.01 ? 1 : 0),
            left: moveState.left || (mX < -0.01 ? 1 : 0),
            right: moveState.right || (mX > 0.01 ? 1 : 0)
          })
          // 92-correct row 4: a long frame (a throttled tab, a busy phone) is cut into <= 0.1 s parts, each the
          // step the walker always took, so the distance is per second at any frame rate and a wall still stops it
          walker.getWorldPosition(walkFrom)
          // drive mode (the kart): forward / back is gas and brake, left / right steers; the stick is analogue.
          // A side / top view steers the same way (the kart turns, the view does not)
          if (ctrl.drive) {
            const gas = Math.abs(mY) > 0.01 ? -mY : (moveState.forward ? 1 : 0) - (moveState.backward ? 1 : 0)
            const steer = Math.abs(mX) > 0.01 ? mX : (moveState.right ? 1 : 0) - (moveState.left ? 1 : 0)
            driveFrame(walker, ctrl, { gas, steer }, realDt)
            if (steer) onChange()
          } else walkFrame(walker, ctrl, padWalkInput, speed, realDt)
          lockPlayPlane(walker)
          // mac-walk-sweep: the touch tests measure the body along this move, not only where it ended
          noteWalk(walkFrom, walker.getWorldPosition(walkTo))
          // 37 R23: the walker's floor, for the body peers draw (eyeHeight is world metres here)
          setLocalFeet(walker.getWorldPosition(feetProbe).y - Math.max(0.1, Number(ctrl.eyeHeight ?? 1.7) || 1.7))
          // roadmap 112: fell out of the world (the VR walker's rule since 30b): back to my start. After the walk
          // was noted, so the way back is not swept as a walk (no pickup or zone on the line is touched)
          respawnAfterFall(get(walkerState))
          const lX = prefs.swapSticks ? pad.lx : pad.rx
          const lY = prefs.swapSticks ? pad.ly : pad.ry
          if ((lX || lY) && playViewLooks()) {
            const tune = lookTuning(prefs.invertY) // 92 (GC2): this game's Look speed / Invert look
            const rate = PAD_LOOK_RATE * pointerSpeed * prefs.lookSensitivity * tune.scale * delta
            applyLook(walker, lX * rate, (tune.invert ? -lY : lY) * rate)
            onChange()
          }
        }
        return
      }

      // GLIDE (a bird): its own rules, world and camera (lib/flight, lazy); until they are in, the bird waits
      if (ctrl?.glide) {
        const bird: any = $cameraParent
        if (bird && $isLocked === true) {
          bird.getWorldPosition(walkFrom)
          glidePlay()?.frame(bird, ctrl, moveState, realDt)
          noteWalk(walkFrom, bird.getWorldPosition(walkTo))
          onChange()
        }
        return
      }

      const beforeX = $cameraParent?.position.x ?? 0
      const beforeZ = $cameraParent?.position.z ?? 0
      // 30b P3: the rig's WORLD pose before this frame's built-in step, for the collision pass
      const beforeWorld: any = $isLocked === true && $cameraParent ? $cameraParent.getWorldPosition(new Vector3()) : null

      // 92-correct row 4: `speed` is per 60 Hz frame (what every saved scene stores); the step is per SECOND
      const step = frameDistance(speed, realDt)
      // 92-input GC4: in a side / top view the keys AND the stick are world directions, folded into one
      // steered "forward" (the walk path's rule); first / third person keep the code that was here
      const steered = !playViewLooks() && $isLocked === true && $cameraParent
      let flyMove = moveState
      if (steered) {
        const p = $gamepadPrefs
        const pad = p.enabled ? getGamepadAxes() : { lx: 0, ly: 0, rx: 0, ry: 0 }
        const sx = (p.swapSticks ? pad.rx : pad.lx) || $touchMove.x
        const sy = (p.swapSticks ? pad.ry : pad.ly) || $touchMove.y
        flyMove = steerPlayMove($cameraParent, {
          ...moveState,
          forward: moveState.forward || (sy < -0.01 ? 1 : 0),
          backward: moveState.backward || (sy > 0.01 ? 1 : 0),
          left: moveState.left || (sx < -0.01 ? 1 : 0),
          right: moveState.right || (sx > 0.01 ? 1 : 0)
        })
      }
      if (flyMove.forward === 1) {
        $cameraParent.translateZ(-step);
      }

      if (flyMove.backward === 1) {
        $cameraParent.translateZ(step);
      }

      if (flyMove.left === 1) {
        $cameraParent.translateX(-step);
      }

      if (flyMove.right === 1) {
        $cameraParent.translateX(step);
      }

      // 21-E5: THE DEFAULT PAD MAPPING - left stick moves, right stick looks. On with NO
      // nodes at all, which is the whole point: a pad should work in a scene nobody
      // authored for a pad. E6's controller nodes are what override this per game.
      //
      // The two gates it needs are already at the top of this task, and both are right:
      // the 'keys' claim (a module driving movement owns the sticks too - same role, and
      // a possessed vehicle must not also walk the camera) and playPointerFree (a menu
      // open means the sticks are DEAD, so a player cannot stroll out of their own menu).
      // What it deliberately does NOT require is document.pointerLockElement: a pad has
      // no pointer to lock, and a controller player may be holding no lock at all.
      // Placed BEFORE the grounded pin and the dungeon slide below, so stick movement
      // inherits eye height and wall collision without a second implementation.
      const padPrefs = $gamepadPrefs
      // W4: the pad's master switch gates THE PAD, never the touch stick — which is why
      // the enabled test moved off this `if` and onto the snapshot below. A phone has no
      // gamepad prefs to go and find, and switching the pad off in Settings must not
      // take the only movement control on the device with it.
      if ($isLocked === true && $cameraParent && !steered) {
        // the deadzone is already applied in the snapshot - that one is the DEVICE's dead
        // centre (Settings > Input), not a game threshold
        const pad = padPrefs.enabled ? getGamepadAxes() : { lx: 0, ly: 0, rx: 0, ry: 0 }
        const touch = $touchMove
        const moveX = (padPrefs.swapSticks ? pad.rx : pad.lx) || touch.x
        const moveY = (padPrefs.swapSticks ? pad.ry : pad.ly) || touch.y
        const lookX = padPrefs.swapSticks ? pad.lx : pad.rx
        const lookY = padPrefs.swapSticks ? pad.ly : pad.ry
        if (moveX || moveY) {
          // stick forward reads NEGATIVE on the standard mapping and forward is -Z, so the
          // vertical axis feeds translateZ directly. The SAME step as the WASD keys above (92-correct
          // row 4: per second, and the speed in force — it read the raw moveSpeed before, so the wheel,
          // a Character Controller and Move Speed never reached a stick)
          $cameraParent.translateX(moveX * step)
          $cameraParent.translateZ(moveY * step)
        }
        if (lookX || lookY) {
          const tune = lookTuning(padPrefs.invertY) // 92 (GC2): this game's Look speed / Invert look
          const rate = PAD_LOOK_RATE * pointerSpeed * padPrefs.lookSensitivity * tune.scale * delta
          // push the stick UP (negative) to look UP, the console default; invertY flips it
          applyLook($cameraParent, lookX * rate, (tune.invert ? -lookY : lookY) * rate)
        }
        if (moveX || moveY || lookX || lookY) onChange()
      }

      // 21-B B3 (DEVX #14): a GROUNDED scene has no Q/E flight and pins the rig
      // to eye height, so a module no longer has to swallow those keys itself.
      const play = resolvePlaySettings($globalScene)

      if (!play.grounded && moveState.up === 1) {
        $cameraParent.translateY(-step);
      }

      if (!play.grounded && moveState.down === 1) {
        $cameraParent.translateY(step);
      }

      if (play.grounded && $isLocked && $cameraParent) {
        const grounded: any = $cameraParent
        // play-here-view-surface: a Play here round with no world stands on the mesh floor under the player (0 otherwise)
        const at = grounded.getWorldPosition(feetProbe)
        grounded.position.y = play.eyeHeight + pinFloorAt(at.x, at.z)
        // 37 R23: the pin stands the eye `eyeHeight` above the camera group's 0.9 m base, i.e. on
        // the floor at that base less 0.9 — tell peers so our body stands on it
        grounded.updateWorldMatrix(true, false)
        setLocalFeet(grounded.getWorldPosition(feetProbe).y - play.eyeHeight - PLAYER_BASE_Y)
      }

      // dungeon collision (58.1): slide the XZ step along the raster walls
      const rig: any = $cameraParent
      if ($isLocked && rig) {
        const data = dungeonData($globalScene)
        if (data) {
          // same store_mutate trap as the spawn above — mutate the resolved rig
          const c = slideMove(data, beforeX, beforeZ, rig.position.x - beforeX, rig.position.z - beforeZ, 0.3)
          rig.position.x = c.x
          rig.position.z = c.z
        }
      }

      // 30b P3: ...and against the physics world's colliders while a simulation runs, so
      // desktop Play stops at a game's walls as the VR walker does (no world, no change)
      if ($isLocked === true && rig && beforeWorld) collideRigStep(rig, beforeWorld, { grounded: play.grounded === true })
      if ($isLocked === true && rig) lockPlayPlane(rig)
      // mac-walk-sweep: this frame's own move (after its collision), for the touch tests
      if ($isLocked === true && rig && beforeWorld) noteWalk(beforeWorld, rig.getWorldPosition(walkTo))

    },
    {
      autoInvalidate: false
    }
  )

    export const unlock = () => document.exitPointerLock()
  
    domElement.addEventListener('pointermove', onMouseMove)
    domElement.addEventListener('pointerdown', onCanvasPointerDown)
    domElement.ownerDocument.addEventListener('pointerlockchange', onPointerlockChange)
    domElement.ownerDocument.addEventListener('pointerlockerror', onPointerlockError)
    domElement.ownerDocument.addEventListener( 'keydown', onKeyDown );
    domElement.ownerDocument.addEventListener( 'keyup', onKeyUp );
    window.addEventListener('wheel', onScroll)

    onDestroy(() => {
      domElement.removeEventListener('pointermove', onMouseMove)
      domElement.removeEventListener('pointerdown', onCanvasPointerDown)
      domElement.ownerDocument.removeEventListener('pointerlockchange', onPointerlockChange)
      domElement.ownerDocument.removeEventListener('pointerlockerror', onPointerlockError)
      domElement.ownerDocument.removeEventListener( 'keydown', onKeyDown );
      domElement.ownerDocument.removeEventListener( 'keyup', onKeyUp );
      window.removeEventListener('wheel', onScroll)
      cancelLockRetry()
    })

    function onScroll( event ) {
      if (!$isLocked) return
      if ($playPointerFree) return // 21-E3: scrolling a menu is not a speed change
      if (!$cameraParent) return
      // 21-B B3: playInteract claims the wheel in CAPTURE phase while carrying
      // something, and says so on the event — never through a one-shot store
      // flag (the twin-Escape lesson)
      if (event.defaultPrevented) return
      // 92-input GC4: a third / side / top view zooms with the wheel (between the node's limits)
      if (playViewWheel(event.deltaY)) return
      // 21-E6 wrote through the store only while a controller was declared, and with
      // none it assigned this component's own `moveSpeed` — which is a `$props()`
      // binding (see the declaration), so the write did not reach the per-frame read
      // and SCROLL CHANGED NOTHING in ordinary play mode. Measured: 20 notches up then
      // 40 down moved a held-W travel not at all (0.400 every time). It writes through
      // the store in BOTH cases now, which is also what makes a Move Speed node able to
      // read the number the wheel just set.
      //
      // PROPORTIONAL, not a fixed step: +-0.01 on a 0.1 default is a 10% nudge at the
      // bottom of the range and a 1% one at the top, so getting from a crawl to a
      // sprint took dozens of notches. A ratio per notch covers 0.01..100 in about
      // forty either way, and it is what a fly-speed control is expected to feel like.
      const current = effectiveSpeed(moveSpeed)
      const factor = event.deltaY > 0 ? 1 / SPEED_STEP : SPEED_STEP
      setPlayMoveSpeed(current * factor)
    }

    /** 53 (A6): physical key -> the game key its press meant @type {Map<string, string>} */
    const heldAs = new Map()
    function onKeyDown( event ) {
      // 21-E3: keys pressed OVER the menu must not arm movement (the claim gates the
      // task, not this listener, so a held W would resume the instant the menu closed).
      // Escape stays exempt - it is the guaranteed way out, and it EXITS PLAY even with
      // a menu open: Esc is not an activation-triggering event, so an Esc-driven re-lock
      // can be refused by the browser, and "close" is not even expressible for a
      // showWhile-bound screen. Games author a Resume button.
      if ($playPointerFree && event.code !== 'Escape') return
      // 53 (A6): the player's remap (Accessibility ▸ Controls) — the game key this press means
      // (null = remapped away). Escape is never remappable. Remembered per physical key so the
      // release ends what the press began even if the table changed in between.
      // (a synthetic key — a touch action button — already speaks the game's code)
      const code = event.code === 'Escape' || event.isTrusted === false ? event.code : playCode(event.code)
      if (code === null) return
      heldAs.set(event.code, code)
      switch ( code ) {
        case 'KeyW': moveState.forward = 1; break;
        case 'KeyS': moveState.backward = 1; break;
        case 'KeyA': moveState.left = 1; break;
        case 'KeyD': moveState.right = 1; break;
        case 'KeyQ': moveState.up = 1; break;
        case 'KeyE': moveState.down = 1; break;
        case 'Space':
          // 21-E6: jump. The EDGE is taken inside charController (a browser repeats
          // keydown while a key is held, so a held Space must still be one jump).
          //
          // Deliberately NOT preventDefault'd, and the collision is already arbitrated:
          // a HUD screen claims keys through its own play-only window-CAPTURE handler,
          // which stopImmediatePropagation()s while a screen is up — so a menu wins over
          // a jump, which is the right precedence. Nothing here consumes Escape either.
          if ($charControl?.mode === 'walk') setJumpRequested(true)
          break;
        case 'Escape':
          // native pointer-lock Esc handles the normal case; this also rescues
          // the stuck state where play mode engaged but the lock never did
          if ($isLocked) {
            // 31 K3: IN A GAME, Escape is the pause menu — open it, or close it (Resume).
            // Leaving play is the menu's "Main menu" / "Back to editor". With a lock held
            // the lock loss below opens it (the browser consumes that Esc anyway).
            if (!document.pointerLockElement && get(shellMenu).open) { closeShellMenu(); break }
            if (!document.pointerLockElement && shellMenuAvailable()) { openShellMenu(); break }
            if (document.pointerLockElement) document.exitPointerLock()
            // 21-E3: with the pointer FREE (menu mode) there is no lock to exit, so this
            // branch is the whole exit path - no pointerlockchange will fire; the camera
            // swap is the camera-follows-isLocked effect, not this handler.
            else $isLocked = false
          }
          break;
      }
    }

    function onKeyUp( event ) {
      const code = heldAs.get(event.code) ?? (event.isTrusted === false ? event.code : playCode(event.code))
      heldAs.delete(event.code)
      switch ( code ) {
        case 'KeyW': moveState.forward = 0; break;
        case 'KeyS': moveState.backward = 0; break;
        case 'KeyA': moveState.left = 0; break;
        case 'KeyD': moveState.right = 0; break;
        case 'KeyQ': moveState.up = 0; break;
        case 'KeyE': moveState.down = 0; break;
        // released UNCONDITIONALLY, whatever the mode is now — the push-to-talk lesson:
        // a mode switch or a modifier mid-hold must never strand the flag down
        case 'Space': setJumpRequested(false); break;
      }
    }
  
    function onMouseMove(event: MouseEvent) {
      if (!$isLocked) return
      // 21-E3: THE OWNERSHIP GATE this handler always needed. It was gated on $isLocked
      // alone, and movementX/Y are nonzero for ordinary unlocked moves - so with the
      // menu open (pointer free, still playing) mousing over a button would have SPUN
      // THE CAMERA under the menu. Also the correct fence against a lock somebody else
      // owns (module possess locks document.body).
      if (document.pointerLockElement !== domElement) return
      if (!$cameraParent) return
      if (!playViewLooks()) return   // 92-input GC4: side + top views fix the view
  
      const { movementX, movementY } = event

      // 92 (GC2): this game's Look speed and Invert look (the mouse has no device invert)
      const tune = lookTuning(false)
      applyLook($cameraParent, movementX * 0.002 * pointerSpeed * tune.scale, (tune.invert ? -movementY : movementY) * 0.002 * pointerSpeed * tune.scale)

      onChange()
    }
  
    // threlte's context camera is a runeToCurrentWritable: `current` is a
    // GETTER ONLY, so `camera.current = x` throws "Cannot set property current
    // ... which has only a getter" and the swap never happened (play mode kept
    // rendering the editor camera). Write through .set().
    // `held` also makes this document-level listener ignore locks it does NOT
    // own — anything else that requests pointer lock (module possess with
    // mouseLook) used to yank $isLocked and the camera with it.
    let held = false

    // 21-E3: THE CAMERA FOLLOWS THE STATE, not the lock event. The two camera.set()
    // calls lived inside onPointerlockChange, which is exactly the path that does NOT
    // fire when play exits from the menu substate (Esc with no lock held, or an external
    // stop) - the editor camera never came back. One effect, every exit path covered.
    $effect(() => {
      camera.set($isLocked === true ? $playerCam : $editorCam)
    })

    function onPointerlockChange() {
      if (document.pointerLockElement === domElement) {
        held = true
        cancelLockRetry()   // W3: it landed
        $isLocked = true
        // a menu was already up when the lock landed (entering play with a visible
        // menu): hand the release to the menu effect by keeping the substate the boss
        if ($playPointerFree) document.exitPointerLock()
      } else if (held) {
        held = false
        // 21-E3: a lock loss is only an EXIT when the menu substate does not own it.
        // The weld between "lost the lock" and "left play mode" is the single line
        // this branch used to be.
        if ($playPointerFree) return
        // 31 K3: in a game a lost lock (Escape, alt-tab) PAUSES into the shell menu — the
        // menu's playPointerFree then owns the pointer, and Resume re-locks
        if (openShellMenu()) return
        $isLocked = false
      }
    }

    // 21-E3: the Firefox fallback - a re-lock without a fresh gesture can be refused,
    // leaving play mode with a visible cursor and no menu. The next click on the canvas
    // IS a gesture, so recapture there. (Chromium allows the gesture-free re-lock after
    // a programmatic exit, so this stays idle.)
    function onCanvasPointerDown() {
      if (noPointerLock()) return   // W4: a touch tap is the look/interact gesture, not a re-lock
      if (playCursorFree()) return   // 30 P3: a click in a free-cursor game is the game's
      if ($isLocked === true && !$playPointerFree && document.pointerLockElement !== domElement) {
        const again: any = domElement.requestPointerLock({ unadjustedMovement: true })
        again?.catch?.(() => {})
      }
    }
  
    function onPointerlockError() {
      // W3: the OLD-SIGNATURE failure signal (no promise to reject). Not addressed to
      // anybody, so `lockRetryUntil` decides whether it was ours — see requestLock.
      // A refusal inside our own window is the expected post-Esc case and not worth a
      // console error; anything else still is.
      if (Date.now() < lockRetryUntil) {
        scheduleLockRetry()
        return
      }
      console.error('PointerLockControls: Unable to use Pointer Lock API')
    }
  </script>
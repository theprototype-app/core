---
paths:
  - "src/lib/recording/sceneAudio*.js"
  - "src/lib/recording/exportAudio*.js"
  - "src/lib/soundEdits.js"
  - "src/lib/soundEditSync.js"
  - "src/lib/soundRuntime.js"
  - "src/lib/audioEngine.js"
  - "src/components/editors/SoundEditPanel.svelte"
---
# Sound: rules

Scene sound in recordings and exports, trim and fade edits, and audio context resume.

## What gets recorded
- **Voices never reach a file.** Recording taps only the music, sfx and instrument buses (`tapSceneMix` sums `bus(name)` after each bus level into its own limiter); the `voice` bus is never connected and the mic reaches no bus. Keep it true by construction, and keep the tap outside `audioEngine.js`. (`recording/sceneAudio.js`) Unit test `sceneSound`; suite `scene-sound-102b`.
- **A moment carries sound only when its slice is audible.** Play makes an audio context even in a silent scene, so the buffer tests the slice for silence; without that every moment would gain an audio track. (`moment/momentBuffer.js`)

## Frame-exact export
- **Place export audio with the frames' own time mapping.** `exportAudioCore.js` is pure and reuses the frames' timeline, range and loop mapping. Flow and module sounds run on their own clock and are not in a frame-exact file. Unit test `exportAudio`.

## Trim and fade
- **Every player plays `editedBuffer(hash, buffer)`; the library bytes are never touched.** That covers soundRuntime, sequencePlayer, sceneMusic and exportAudio; a new player that skips it ignores trims. (`soundEdits.js`)
- **Sound edits are one latest-wins scene singleton.** The `soundedits` message is room scoped and the handshake pushes it only when stamped; the save field `soundEdits` is written only when non-empty, and an absent field clears on load because a scene load replaces the whole world.
- **Keep `soundEditKey` in soundRuntime's loop key.** It is what restarts a playing loop when its edit changes.
- **Keep `soundEditSync.js` lazy and outside history's import tree.** It holds the `soundedit` undo kind, the preview WAV and the waveform peaks. Unit test `soundEdits`; suite `sound-trim-102b`.

## Audio context
- **Resume audio through `audioEngine.resumeAudio`, never a local `state === 'suspended'` check.** WebKit's AudioContext has a fourth state, `interrupted`. (`audioEngine.js`: `resumable`)

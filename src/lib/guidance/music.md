# music: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Web MIDI input
Files: `src/lib/midiInput.js:200` (`resumeMidiIfGranted`), `src/lib/midiInput.js:81` (`midiTarget`), `src/lib/audioDevices.js:612` (`noteDevice`), `src/components/menu/settings/MidiInputSection.svelte:59` (`#midi-explain`), `src/lib/sdk/audio.js:185` (`onMidi`)
- `midiInput.js` is Web MIDI input. It adds nothing on the wire: a key is the same `noteDevice` call a click makes (local onNote + one stamped `devicenote`), so every peer hears it.
- The MIDI side (inputs, target, permission) is local.
- `requestMIDIAccess` is never called at boot. The Music toolbox's `MidiInputSection.svelte` explains once (`#midi-explain`), then asks, with sysex off.
- `resumeMidiIfGranted` (called from `startMusicToolbox`) reconnects silently only when `safeStorage.midiInput === '1'` and `navigator.permissions` says `granted`.
- Target order: `midiTarget` (a picked uuid), else the last selected device with an `onNote` (sticky across a deselect), else the only one.
- `spec.heldNotes` opts a device into `{gate: 0}` on key down plus `{velocity: 0, off: true}` on key up (music-voice's VR-trigger shape).
- Without `spec.heldNotes` a key plays the device's own length and no off goes out. Why: an older device would read an off as a second note.
- An off goes to the device its note-on went to. CC 64 defers offs.
- SDK: `api.audio.onMidi(fn)` (registers, journaled synchronously) and `api.audio.midi()`.
- Suites: vitest `midiInput`; e2e `midi-input` (a faked MIDIAccess init script, two peers, toolbox folded and unfolded).

## Piano roll
Files: `src/lib/pianoRoll.js:53` (`normalizeRoll`), `src/lib/pianoRoll.js:201` (`startPianoRoll`), `src/lib/pianoRoll.js:119` (`setRoll`), `src/lib/musicToolbox.js:36` (`PIANO_ROLL_ID`), `src/lib/musicClock.js:151` (`wallForBeat`)
- `pianoRoll.js` + `PianoRollEditor.svelte` are the toolbox `mod-core-pianoroll`, registered while a kind with an `onNote` exists.
- The clip is the device document: the undeclared param `roll`, a JSON string. Why (the drum machine's `pattern` precedent): it replicates, saves, undoes and reaches a late joiner with no channel of its own.
- `normalizeRoll` runs at every boundary; the wire carries tuples.
- Nothing crosses the wire during playback. `startPianoRoll` (from `startMusicToolbox`) is one repeating sixteenth on the look-ahead scheduler that plays every clip locally with `noteDevice(..., {replicate: false})` at `wallForBeat` of its beat, with the length as `gate`.
- Every peer holds the same `startedAt`, so the stamps agree. A `late` sixteenth is skipped.
- Edits follow the knob pattern: a click or key is one `setRoll`; a drag previews (66 ms throttled broadcast) and commits one entry with `before`.
- The grid adds on click, not pointerdown. Why: a finger starting a scroll on a phone makes no click.
- Enter adds from the keyboard. Delete and the arrows are captured on the grid. Why: they would otherwise delete or move the object.
- The editor redraws by comparing the stored string per frame. Why: an undo or a peer's write has no store to say so.
- Suites: vitest `pianoRoll`; e2e `piano-roll` (two peers + a late joiner, folded and unfolded).

## Audio SDK: transport, sample import, log params
Files: `src/lib/sdk/audio.js:215` (`onTransport`), `src/lib/sdk/audio.js:257` (`importSample` body), `src/lib/paramScale.js:13` (`isLogParam`), `src/components/ui/DragRow.svelte:82` (log step), `src/lib/assetShare.js:40` (`MAX_SHARED_BYTES`)
- `api.audio.onTransport(fn)` is a 'registers' call, journaled synchronously, deduped on playing/bpm/startedAt/swing/barsPerLoop so a running transport never calls it per beat.
- The lifecycle fixture probes `onTransport` with a tempo change, which a store subscriber hears synchronously.
- `api.audio.importSample(bytes, name)` is a 'content' call: `addItemFromBytes` + `sendAsset`, the recorded-take path. It checks the audio name, the bytes and `MAX_SHARED_BYTES`.
- `scale: 'log'` on range params goes through the leaf `paramScale.js` (`isLogParam` / `toUnit` / `fromUnit` / `moveAlong`).
- DragRow's `scale` prop moves one 240th of the log travel per pixel and per arrow press, matching the linear device rows' `(max-min)/240` step.
- The Inspector and the Music toolbox device rows pass `p.scale`; the VR knob keeps an unsnapped `raw` position for log params.
- Stored values stay plain numbers.
- Suites: vitest `paramScale`; e2e `audio-sdk-gaps` (two peers; the VR knob through the music-vr-patch synthetic-pose seams).

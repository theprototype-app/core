---
paths:
  - "src/lib/midiInput.js"
  - "src/lib/pianoRoll.js"
  - "src/lib/paramScale.js"
  - "src/lib/sdk/audio.js"
  - "src/components/menu/PianoRollEditor.svelte"
  - "src/components/menu/settings/MidiInputSection.svelte"
---
# Music: rules

Web MIDI input, the piano roll, and the audio SDK's transport, sample and log-param calls.

## Web MIDI input
- **MIDI adds nothing on the wire.** A key is the same `noteDevice` call a click makes (local `onNote` plus one stamped `devicenote`); inputs, target and permission stay local. (`midiInput.js`) Unit test `midiInput`; suite `midi-input`.
- **Never call `requestMIDIAccess` at boot.** The toolbox explains once, then asks, with sysex off; `resumeMidiIfGranted` reconnects silently only when the stored flag is set and `navigator.permissions` says `granted`.
- **Send a note-off only to a device with `spec.heldNotes`.** Without it a key plays the device's own length; an older device would read an off as a second note.
- **An off goes to the device its note-on went to, and CC 64 defers offs.** The target can change while a key is held. (`midiTarget`)

## Piano roll
- **The clip is the device document: the undeclared param `roll`, a JSON string.** That is why it replicates, saves, undoes and reaches a late joiner with no channel of its own (the drum machine's `pattern` works the same way). Run `normalizeRoll` at every boundary. (`pianoRoll.js`) Unit test `pianoRoll`; suite `piano-roll`.
- **Nothing crosses the wire during playback.** Each peer plays every clip locally with `noteDevice(..., {replicate: false})` at `wallForBeat` of its beat; all peers hold the same `startedAt`, so the stamps agree. A late sixteenth is skipped, not played late. (`startPianoRoll`)
- **The grid adds a note on click, not pointerdown.** A finger starting a scroll on a phone makes no click.
- **Capture Delete and the arrow keys on the grid.** Otherwise they delete or move the selected object.
- **The editor redraws by comparing the stored string each frame.** An undo or a peer's write raises no store.

## Audio SDK
- **`onMidi` and `onTransport` are "registers" calls, journaled synchronously; `importSample` is a "content" call on the recorded-take path.** `onTransport` is deduped on playing, bpm, startedAt, swing and barsPerLoop, so a running transport never calls back per beat. (`sdk/audio.js`)
- **Log-scale params go through `paramScale.js`, and stored values stay plain numbers.** `DragRow`'s `scale` prop steps one 240th of the log travel, matching the linear rows; the VR knob keeps an unsnapped raw position for log params. Unit test `paramScale`; suite `audio-sdk-gaps`.

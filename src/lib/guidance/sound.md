# sound: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## What sound is recorded into videos and moments
Files: `src/lib/recording/sceneAudio.js:52` (`tapSceneMix`), `src/lib/recording/sceneAudio.js:87` (`openSceneAudioTrack`), `src/lib/recording/sceneAudio.js:163` (`createSceneAudioRing`), `src/lib/recording/recordingCore.js:99` (`pickAvMimeType`), `src/lib/moment/momentBuffer.js:465` (silence test)
- What is recorded is the engine's non-voice buses (music, sfx, instruments), tapped after each bus level by the lazy `recording/sceneAudio.js`.
- `tapSceneMix` sums `bus(name)` into its own limiter copy, so audioEngine.js stays unchanged.
- The `voice` bus is never connected and the mic reaches no bus, so voices cannot get into a file by construction. Keep it that way.
- Previews (`<audio>` elements) are not the scene and are not recorded.
- Live video: `openSceneAudioTrack` (a MediaStreamAudioDestination) feeds the MediaRecorder take; `pickAvMimeType` picks webm+opus, else mp4+aac.
- Moments: `createSceneAudioRing` (AudioWorklet `sceneAudioTap.worklet.js`, ScriptProcessor fallback) is stamped on the performance clock via `getOutputTimestamp`, beside the moment frames. A silent gain to the destination keeps it pulled.
- Play makes an audio context even in a silent scene, so a moment carries sound only when its slice is audible (above -80 dBFS). This is the zero-change rule.
- Suites: unit `sceneSound`; e2e `scene-sound-102b`.

## Sound in a frame-exact export
Files: `src/lib/recording/exportAudioCore.js:32` (`timelineSegments`), `src/lib/recording/exportAudio.js:11` (`EXPORT_SAMPLE_RATE`), `src/lib/recording/exportSinks.js:59` (`videoSink`), `src/lib/recording/exportSinks.js:111` (`NO_AUDIO_ENCODER`)
- `exportAudioCore.js` is pure: it places the timeline's audio clips on the file clock with the frames' own mapping (timelineTime / rangeTime, loops, Film's ranges), plus the music bed from the phase heard at Start.
- `exportAudio.js` renders it in an OfflineAudioContext before the first frame.
- Flow and module sounds run on their own clock and are not in a frame-exact file.
- `exportSinks.videoSink` takes `audio` (planar PCM from t=0) and adds a Mediabunny `AudioSampleSource`: aac, else opus; for webm opus, else vorbis. It is fed a little ahead of each video frame.
- No audio encoder means a silent file plus the note `NO_AUDIO_ENCODER`.
- Prefs: `sound`, default on. Results carry `sound` (the codec) and a note.
- Suite: unit `exportAudio`.

## Trim and fade a sound
Files: `src/lib/soundEdits.js:95` (`editedBuffer`), `src/lib/soundEdits.js:67` (`soundEditKey`), `src/lib/soundEditSync.js:19` (`commitSoundEdit`), `src/components/editors/SoundEditPanel.svelte`, `src/lib/peerScenes.js:632` (`soundedits` room scope)
- `soundEdits.js` is a leaf holding a latest-wins scene singleton `{edits: {hash: {start, end, fadeIn, fadeOut, normalize}}, changedAt}`.
- Wire message `soundedits` is ROOM_SCOPED; the handshake pushes it only when stamped.
- The save field `soundEdits` is written only when non-empty; an absent field clears on load. Why: a scene load is a whole-world replace.
- `editedBuffer(hash, buffer)` is what every player plays: soundRuntime, sequencePlayer, sceneMusic, exportAudio. The library bytes are never touched.
- soundRuntime's loop key holds `soundEditKey`, so an edit restarts a playing loop.
- `soundEditSync.js` is lazy and outside history's import tree: it holds the `soundedit` undo kind, the preview WAV and the waveform peaks.
- `SoundEditPanel.svelte` is lazy, in FilePreviewWindow for a library sound: E opens it, I / O mark in file time (while the edit plays, the player's clock starts at the edit's start).
- Agent tools place_sound / set_music take `trim`.
- Suites: unit `soundEdits`; e2e `sound-trim-102b`.

## Safari: audio resume and clipboard writes
Files: `src/lib/audioEngine.js:171` (`resumeAudio`), `src/lib/audioEngine.js:160` (`resumable`), `src/lib/diagnostics.js:306` (`copyDiagnostics`), `src/components/moment/MomentDialog.svelte:253` (`copyPicture`)
- Resume audio through `audioEngine.resumeAudio` (`resumable` = suspended | interrupted), never a local `state === 'suspended'` check. Why: WebKit's AudioContext has a fourth state, 'interrupted'.
- A clipboard write must be issued inside the click before any await: pass the slow part as a promised ClipboardItem value (`copyDiagnostics`, MomentDialog copyPicture).

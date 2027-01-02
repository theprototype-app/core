---
paths:
  - "src/lib/ai/speakableCore.js"
  - "src/lib/ai/tts.js"
  - "src/lib/ai/ttsPlayback.js"
  - "src/lib/ai/handsFree*.js"
  - "src/lib/ai/aiState.js"
  - "src/components/menu/settings/AiSttSettings.svelte"
  - "src/components/play/VRAiPanel.svelte"
  - "src/lib/vr/aiPanel.js"
---
# AI voice: rules

Spoken replies (text to speech) and the hands-free mode of the AI window.

## Loading and boot size
- **Reach the speech modules only through `loadSpeech()`.** `tts.js`, `ttsPlayback.js` and the hands-free modules are static imports of the assistant's lazy chunk. A static import elsewhere puts them on a boot; a dynamic `import()` of any of them makes a build file, and the build is at its file ceiling. (`aiState.js`: `loadSpeech`)
- **Keep the boot seam in `aiState.js` small.** Only `speakReplies`, `speaking`, `ttsHint`, `replySpeech.feed/stop` and `loadSpeech()` live there; the play boot has almost no headroom left.
- **Add no debugHooks `import('./ai/aiState.js')` row.** It puts a namespace object on the boot. Tests reach the stores at `aiAssistant.speech.state.*` and the modules at `aiAssistant.speech.tts` / `.ttsPlayback` / `.handsFree`.
- **Load the worklet from a `?raw` import through a Blob URL.** Never `new URL('./x.worklet.js', import.meta.url)`: the build inlines a file that small as a `data:` URL, and the CSP script-src (self, wasm, `blob:`) refuses it, so it works on dev and fails in a build. (`handsFree.js`: `workletSource`)

## Spoken replies
- **No voice for a language means silence plus `ttsHint`.** Never speak with the wrong language's voice.
- **Do not add an in-browser voice model.** Decided: engines are the Browser voice or a speech server; Custom and lab engines have no address baked in.
- **Keep `replySpeech.stop()` bumping its counter.** Text fed before a stop must never be spoken after it. `stopSpeaking()` runs on Esc, the mic, a new message, Stop, the switch going off and a hidden tab. (`ttsPlayback.js`)
- **An agent's second `reply({text})` adds a paragraph to the same streamed reply.** It does not replace it, so the cutter must not restart or respeak the first part. (`speakableCore.js`: `createReplyCutter`; e2e `ai-speak`)
- **The AI reaches only the Speak replies switch.** `show {action: "preference", preference: {name: "speak_replies"}}` at the ask-once tier. The engine, the address, the key and the microphone are never AI-reachable.

## Hands-free
- **Never make the mode or the headphones switch AI-reachable.** Both open or widen the microphone, which is a permission answer, never a tier: no tool, action or preference row. The mode is never stored and never started by an app.
- **Half-duplex by default.** While the app speaks, the hands-free clone is disabled and its frames are dropped. Voice interruption exists only behind "I am wearing headphones" (off by default) and turns itself off after two self-heard interruptions in 60 s.
- **Start only with a speech server engine.** Page audio goes through Web Audio into `bus('voice')`, which the echo canceller knows; the Browser voice (`speechSynthesis`) is outside it and is refused.
- **End the mode and stop the track in the same tick.** On the button, the window or tab out of sight, the track ending, the idle and dropped-turn limits, an engine switched to Browser, a voice typing error.
- **End on `aiAssistantHidden`, not on unmount.** Closing the AI window does not unmount `ChatAssistant`.
- **A spoken turn reaches an agent as an ordinary message with no mark.**

## VR panel and phones
- **One session, two windows.** The `handsFree` store carries `owner` ('window' | 'vr' | ''), set by `startHandsFree({owner})`. Each window's out-of-sight, busy and unmount rules end only its own session; closing the VR panel (or leaving VR) ends the panel's.
- **The talk binding never switches the mode.** While hands-free speaks, a press cuts the voice and listens; its release is swallowed too (`aiTalkHold` returns true on both edges). Otherwise it is hold-to-talk; hands-free waits while `dictation` is not idle.
- **Keep `vr/aiPanel.js` thin.** It is on the play boot: only `vrHf = {toggle, talk}`, two action names and a flag. The logic is in the lazy `VRAiPanel.svelte` via `loadSpeech()`; its icon is added to `LUCIDE_NODES` from the panel chunk, not written into `iconData.js`.
- **First start in VR: a second press of the button agrees** (the first shows the first-start text over the thread).
- **iPhone and iPad are refused.** `appleTouchDevice()` (deviceClass.js) hides `#ai-handsfree`, shows `#ai-hf-ios` in Settings and makes `handsFreeMissing()` refuse; flip it only when the room test hears the reply on an iPhone. (e2e `vr-handsfree`, vitest `handsFreeDevices`)

## Core and microphone traps
- **Count time in 20 ms worklet frames, never the wall clock.** The core stays pure and testable. (`handsFreeCore.js`: `createHandsFreeCore`; vitest `handsFreeCore`)
- **Keep digital-silence frames (<= -110 dBFS) out of the noise floor.** A track's first frames and a disabled clone would drag the floor down.
- **Nothing counts as voice until the floor has its 3 s window of real frames** after the microphone opens.
- **Never use the `dictation` store for the open microphone.** `ttsPlayback` stops speech when `dictation.state === 'recording'`.
- **Set `enabled` on the hands-free clone only.** Voice chat's track and push-to-talk stay untouched.
- **Swap the reply feed, do not flip the stored switch.** `setHandsFreeSpeech` swaps `replySpeech.feed` while the mode is on and puts it back at the end. (`ttsPlayback.js`)
- **Retune thresholds from recordings.** The `HF` values come from room recordings; use the room test in `tools/voice-room`, not guesses.

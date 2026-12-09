# ai-voice: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Spoken replies: files and behaviour
Files: `src/lib/ai/speakableCore.js:179` (`createReplyCutter`), `src/lib/ai/tts.js:63` (`TTS_KEY`), `src/lib/ai/ttsPlayback.js:286` (`stopSpeaking`), `src/lib/agentChat.js:253` (`applyAgentChatMessage`), `src/components/menu/settings/AiSttSettings.svelte`
- The AI window's and the VR AI panel's speaker button read replies aloud. Settings > AI > Voice (`AiSttSettings.svelte`) is one page for both voice typing and spoken replies.
- `ai/speakableCore.js` is pure: the speakable filter (no code, links, uuids or long numbers), `createReplyCutter` (a streamed text gives its complete sentences, each once; `SPEAK_LIMITS` short = 2 sentences, full = 40), `detectLang`, `pickVoice`.
- `ai/tts.js` holds the engines and the config under key `aiTts`: Browser voice (default), OpenAI, Custom, Mac-PC lab. The last two have no address baked in.
- Server engines post to `/audio/speech` and take their lists from `/v1/models` + `/v1/audio/voices` when the server has them. There is a model + voice per language, en and ru.
- `ai/ttsPlayback.js` is the queue: one sentence per request, with the next one prefetched.
- `stopSpeaking()` runs on Esc, the mic, a new message, Stop, the switch going off and a hidden tab.
- No voice for a language means silence plus `ttsHint`, never the wrong voice.
- There is no in-browser voice model, by decision. Do not add one.
- Feeds: `assistant.js` (its own streamed bubble) and `agentChat.applyAgentChatMessage` (an agent's reply or `ask` question addressed to this person).
- Trap: an agent's second `reply({text})` adds a paragraph to the same streamed reply (agentInboxCore); it does not replace it.
- Trap: `replySpeech.stop()` bumps a counter so text fed before a stop is never spoken after it.
- AI reach: `show {action:"preference", name:"speak_replies"}` changes the switch only, at the ask-once tier. The engine, the address, the key and the mic are never AI-reachable.
- Suites: vitest `speakable`, `tts`; e2e `ai-speak` (mock `/audio/speech`, fake `speechSynthesis`, the agent package's streamed reply).

## Spoken replies: the lazy rule and the small boot seam
Files: `src/lib/ai/aiState.js:46` (`loadSpeech`), `src/lib/ai/aiState.js:49` (`replySpeech`), `src/lib/ai/aiState.js:73` (`speakReplies`), `src/lib/ai/assistant.js:31` (`speech`), `src/lib/debugHooks.js:329` (speech note)
- The boot holds only the seam in `ai/aiState.js`: `speakReplies` (key `aiSpeak`), `speaking`, `ttsHint`, `replySpeech.feed/stop`, `loadSpeech()`.
- tts.js and ttsPlayback.js ride the assistant's lazy chunk, and `loadSpeech()` is the one way to them. A static import elsewhere puts them on a boot. A dynamic `import()` of either makes a build file (+1, measured; the ceiling is 900).
- Keep the seam small. Why: it costs the play boot 0.7 KB of its last 1.0 KB of headroom.
- Do not add a debugHooks `import('./ai/aiState.js')` row. Why: it puts a namespace object on the boot.
- Tests reach the stores at `aiAssistant.speech.state.*` and the modules at `aiAssistant.speech.tts` / `.ttsPlayback`.

## Hands-free: the three rules and what the AI may not do
Files: `src/components/menu/chat/ChatAssistant.svelte:668` (`#ai-handsfree`), `src/lib/ai/handsFree.js:44` (`aiHandsFree`), `src/lib/ai/handsFree.js:87` (`handsFree`), `src/stores/appStore.js:162` (`aiAssistantHidden`)
- The AI window's Hands-free button (`#ai-handsfree`) listens, sends what was said as this window's own message with no press, speaks the reply, then listens again.
- Half-duplex by default: while the app speaks, the hands-free clone is disabled and its frames are dropped. Esc, the Speaking line, Stop or the mic button cut the voice.
- Voice interruption exists only behind "I am wearing headphones" (key `aiHandsFree` `{headphones, seen}`, off by default). Two self-heard interruptions in 60 s turn it off.
- Page audio only: the mode starts only with a speech server engine (Web Audio into `bus('voice')`, which the echo canceller knows). The Browser voice (`speechSynthesis`) is refused with its message.
- The mode ends, with the track stopped in the same tick, on: the button, the tab or window out of sight, a hidden tab, the track ending, 5 idle minutes, 5 dropped turns, an engine switched to Browser, a voice typing error.
- The AI window closing does not unmount `ChatAssistant`; `aiAssistantHidden` is what ends the mode.
- The mode is never stored and never started by an app.
- AI reach: no for the mode and no for the headphones switch. Why: both open or widen the microphone, which is a permission answer, never a tier. No tool, action or preference row exists for them; do not add one.
- A spoken turn reaches an agent as an ordinary message with no mark.
- Out of scope: the VR panel and phones, voice interruption on speakers, any in-browser voice model, wake words.
- Suites: vitest `handsFreeCore`; e2e `ai-handsfree` (fake microphone, mocked servers, the agent package).

## Hands-free: core, worklet and microphone traps
Files: `src/lib/ai/handsFreeCore.js:368` (`createHandsFreeCore`), `src/lib/ai/handsFreeCore.js:62` (`HF`), `src/lib/ai/handsFree.js:11` (`workletSource`), `src/lib/ai/ttsPlayback.js:132` (`setHandsFreeSpeech`), `src/lib/ai/handsFree.js:412` (`handsFreeTest`)
- `ai/handsFreeCore.js` is pure: `HF` thresholds, `LevelDetector` + `NoiseFloor`, `Segmenter`, hanging words, silence phrases, echo check, `Downsampler`, `pcmToWav`, and `createHandsFreeCore`, the state machine off / listening / hearing / sending / thinking / speaking.
- Every timer in the core counts 20 ms worklet frames. No wall clock.
- `ai/handsFree.js` holds the microphone clone, the worklet, and the wiring to `transcribe()`, `ttsPlayback` and the AI window's send. Its store is `handsFree` `{state, ask, notice, headphones}`.
- `ai/handsFree.worklet.js` posts raw 20 ms frames and writes no output.
- The worklet adds no build file: its source is a `?raw` import loaded from a Blob URL. Do not use `new URL('./x.worklet.js', import.meta.url)`. Why: the build inlines a file that small as a `data:` URL and the CSP (`csp.config.js` script-src: self, wasm, `blob:`) refuses `data:` scripts, so it works on dev and fails in a build.
- The thresholds come from recordings (12 dB / 100 / 320 / 700 / 1200 ms, tail guard 350 ms). Retune them with the room test, `tools/voice-room` (a stand-alone page, not in the build).
- Digital-silence frames (<= -110 dBFS: a track's first frames, a disabled clone) must never reach the noise floor.
- Nothing counts as voice until the floor has its 3 s window of real frames after the microphone opens.
- Hands-free never uses the `dictation` store for its open microphone. Why: `ttsPlayback` stops speech when `dictation.state === 'recording'`.
- `enabled` is set on the hands-free clone only. Voice chat's track and push-to-talk are untouched.
- While the mode is on, `setHandsFreeSpeech` swaps `aiState.replySpeech.feed` for the queue's own, so replies are spoken without the stored Speak replies switch (+0 boot bytes). It puts the feed back at the end.
- Lazy: the hands-free modules are static imports of the assistant's chunk, reached at `loadSpeech().handsFree`, and in tests at `aiAssistant.speech.handsFree` (`handsFreeTest.setMicSource` gives a fake microphone). No dynamic import and no debugHooks row.

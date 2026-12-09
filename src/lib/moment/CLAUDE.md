# src/lib/moment: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Moment modules and the eligibility rule
Files: `src/lib/moment/momentCore.js:134` (`momentBlocker`), `src/lib/moment/momentCore.js:217` (`resampleFrames`), `src/lib/moment/momentStores.js:35` (`momentRecording`), `src/lib/moment/momentBuffer.js:442` (`takeMoment`), `src/components/moment/MomentHost.svelte`
- The feature lives in `src/lib/moment/`. `momentCore.js` is pure: the ring runs on a fake clock in tests.
- `momentBlocker` is the one eligibility rule, checked in this order: player, setting, browser, memory, slow, vr, idle. Do not add a second rule elsewhere.
- `clampTrim` keeps a trim between 3 and 10 s.
- `resampleFrames`: output frame i shows the latest capture at or before start + i/fps, so the file is exactly round(len x fps) frames at the game's speed whatever the capture rate.
- `momentStores.js` is a leaf: `momentRecording` ("Recording the last 10 s", local), `momentStatus`, `momentOpen`, `openMoment`.
- `momentBuffer.js` is lazy, loaded on the first Play by `components/moment/MomentHost.svelte`. It must never be in the boot graph.
- Debug: the `momentStores` row, plus `momentBuffer` registered at runtime (its `state()` carries the cost numbers).
- Suites: unit `moment`; e2e `moment-share`.

## The capture tap
Files: `src/lib/recording/recordingStores.js:103` (`setMomentTap`), `src/lib/moment/momentBuffer.js:352` (tap install), `src/lib/moment/momentEncode.worker.js`, `src/lib/moment/momentCore.js:29` (`MOMENT_DESKTOP_GUARD_MS`), `src/lib/scenePhysics.js:228` (`moments`)
- The tap is `setMomentTap` (exported by recorder.js): the RecordingDriver capture stage calls it while no recording runs. Without a tap it costs one null check.
- At 15 fps or less the tap calls `createImageBitmap(canvas, {resizeWidth/Height})`, a snapshot taken synchronously in the frame that drew it: 640 px long side, 480 on a phone.
- The bitmap is transferred to `momentEncode.worker.js` (OffscreenCanvas to JPEG). The fallback is a 2D canvas + toBlob.
- Only the canvas is captured: no HUD DOM, editor, chat, voice or mic.
- Leaving Play, VR, the setting off, or being a player of a published game without `play.moments` means disarm and forget.
- The preview takes the frames (`takeMoment`; the buffer is frozen while `momentOpen`) and gives them back on close (`returnMoment`).
- `play.moments: true` lives in scenePhysics' play block, present only when allowed (Configure Scene > Play). `embedMode` means "a published game's player".
- The frame-cost meter disarms the buffer for the visit when its mean per-frame main-thread cost passes 1 ms (phone) or 2.5 ms (desktop).

## Preview dialog, export and keys
Files: `src/components/moment/MomentDialog.svelte:275` (Escape capture), `src/lib/moment/momentExport.js:16` (`MOMENT_FORMATS`), `src/components/ui/ExportProgress.svelte`, `src/components/hud/HudLayer.svelte:205` (`menuWanted`), `src/lib/moment/momentStores.js:164` (`MOMENT_PAD_BUTTON`)
- `MomentDialog.svelte` is a menu in Play: HudLayer's `menuWanted` frees the pointer.
- The dialog eats Escape in a window capture listener. Why: otherwise the pointer-lock Escape also leaves Play.
- `momentExport.js` writes through the video export's `createSink` + `exportPlan`. Do not add a second encoder.
- `components/ui/ExportProgress.svelte` is the Recording dialog's pill extracted: ids `recording-*` are unchanged, the moment's are `moment-*`.
- F8 is a window capture listener in the buffer. Why: the shortcut table stands down in Play.
- The pad button is `GamepadSelect`, through inputRuntime.onInput.
- The Play bar buttons are `#moment-share` (PlayBanner) and `#embed-moment` (EmbedChrome).

## A take: start and stop recording
Files: `src/lib/moment/momentCore.js:312` (`takeLimits`), `src/lib/moment/momentCore.js:150` (`canTakeMoment`), `src/lib/moment/momentStores.js:129` (`toggleMomentTake`), `src/lib/moment/momentBuffer.js:476` (`returnMoment`), `src/components/moment/MomentButton.svelte:10` (button ids)
- The Play bar's record button (`#moment-share-record` / `#embed-moment-record`, in `MomentButton.svelte`; Shift+F8) starts a take. The same press stops it and opens the preview with all of it.
- For a take `takeMoment()` answers `take: true`; the dialog trims up to the whole take, and its title is "Share a recording".
- Limits come from `momentCore.takeLimits`: 60 s or 160 MB of kept JPEGs; on a phone or low-memory device 20 s or 48 MB (the phone export limit); whichever comes first (`takeFull`).
- A take that hits a limit stops itself and says why (`takeEndText`).
- A GIF is refused past 20 s (`MOMENT_GIF_MAX_SECONDS`).
- A take is a second ring in `momentBuffer.js`: the window and byte cap of the last-seconds ring never bite.
- A take needs no always-on buffer: `momentBlocker` reads `taking`, and `canTakeMoment` is the check.
- A take is exempt from the low-memory and frame-cost blockers. Why: the person asked for it.
- Start drops the last-seconds frames.
- A take is not given back on close (`returnMoment(frames, true)`); closing an unmade take asks once.
- A take is stopped and kept when Play ends under it ('ended').
- `momentStatus` carries `canTake`, `taking`, `takeSeconds`, `takeMax`.
- `momentStores.toggleMomentTake` is the one entry; the buffer registers the handler.
- `MomentButton.svelte` is lazy: PlayBanner / EmbedChrome import it once `momentStatus.loaded`. Why: with the record button in the boot graph Play was 0.6 KB over its budget; lazy, boot is play -0.1 KB / editor +0.0 KB gz against the release before it.

## Always-on recording is off by default
Files: `src/lib/moment/momentStores.js:11` (`MOMENT_SETTING_KEY`)
- "Recording the last 10 s" is default off, stored under the key `moment:lastSeconds`.
- The old key `moment:record` says nothing and is removed. Why: an earlier release wrote `moment:record` = '1' on every load, so nobody chose it.
- Off means no tap, no worker and no frame until Start.
- The measured numbers are in the store's comment: on the 4090 slot no fps cost at 1x; CPU-throttled 4-6x a small, uneven cost of 0 to -4 fps between runs.
- A suite about the last seconds seeds `'moment:lastSeconds': '1'`.

## Quality presets
Files: `src/lib/moment/momentCore.js:354` (`MOMENT_QUALITY_PRESETS`), `src/lib/moment/momentCore.js:412` (`momentVideoBitrate`), `src/lib/moment/momentCore.js:425` (`momentOutputPlan`), `src/lib/moment/momentStores.js:107` (`momentQuality`)
- `momentCore.MOMENT_QUALITY_PRESETS` Small / Standard / High set what is captured: 480 px 10 fps / 640 px 15 fps / 960 px 30 fps. A phone keeps its small frame.
- They also set what each file is written at: GIF 360/640/720 px at 10/15/20 fps; MP4 at the capture size.
- MP4 bitrate is `momentVideoBitrate`: 0.07 / 0.1 / 0.2 bits per pixel per frame with a 250 kbit / 500 kbit / 1 Mbit floor, handed to the sink as `SinkOptions.bitrate`.
- Standard is exactly what the release before presets wrote. Do not change Standard's numbers.
- `momentOutputPlan` never goes above the capture; when `limited`, the dialog says the preset applies from the next capture.
- The choice is the local store `momentStores.momentQuality` (key `moment:quality`), set in the preview (`#moment-quality`).

## Logo on a moment
Files: `src/lib/moment/momentLogo.js:24` (`momentLogoStamp`), `src/lib/export/badgeLogo.js:6` (`BADGE_LOGO_BOX`), `src/lib/moment/momentCore.js:490` (`momentLogoLayout`), `src/lib/moment/momentCore.js:468` (`momentLogoLabel`), `src/lib/moment/momentStores.js:112` (`momentLogo`)
- `momentLogo` (key `moment:logo`) is small (default) | big | off.
- The buttons are `[Small logo] [Big label] [Remove logo]` in that order; Remove is the danger button; there is one advice line (`MOMENT_LOGO_ADVICE`).
- The logo is drawn into each frame before encoding by `moment/momentLogo.js`, which is lazy and loaded only when there is a logo to draw.
- The artwork comes from `export/badgeLogo.js`: the game export badge's artwork as data, which `MadeWithBadge.svelte` reads too.
- Placement is `momentCore.momentLogoLayout` (pure).
- Big label is the mark plus `momentLogoLabel(known)`: the scene's share link name (`publishedLink.title` with a link, else `exportConfig.title`, else a community game opened from its share page while `gameIdentity.pendingFork`), and `theprototype.app` when there is none.
- The label is one clean line of at most 32 code points, resolved in MomentDialog from stores with no request.

## The assistant may not control moments
Files: `src/lib/ai/prefsCore.js:307` (`NEVER`)
- AI access is no for all four (never tier): starting or stopping a capture of the person's screen, the always-on switch, the quality and the logo belong to the person.
- `prefsCore.NEVER` refuses the words in two last rows, so an older row's reason wins: logo as a whole word or watermark gives "sharing and publishing"; moment, record or capture gives "privacy".
- No PREFS row exists for them (a unit row asserts it).
- Suites: unit `moment` (with rows for takes, presets, logo layout and the stores); e2e `moment-capture-controls`, `moment-share`, `scene-sound-102b`.

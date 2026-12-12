# Moments: rules

Sharing the last seconds or a recorded take of Play: the capture buffer, the preview dialog and the export.

## Boot graph and module shape
- **`momentBuffer.js` must never be in the boot graph.** `components/moment/MomentHost.svelte` loads it on the first Play. `MomentButton.svelte` is lazy too (PlayBanner and EmbedChrome import it once `momentStatus.loaded`) because the record button put Play over its boot budget, and `momentLogo.js` loads only when there is a logo to draw.
- **Keep `momentCore.js` pure and `momentStores.js` a leaf.** The ring runs on a fake clock in the unit test `moment`.
- **`momentBlocker` is the one eligibility rule.** It checks player, setting, browser, memory, slow, vr, idle in that order; do not add a second rule elsewhere. `canTakeMoment` is the check for a take.
- **`momentExport.js` writes through the video export's `createSink` + `exportPlan`.** Do not add a second encoder.
- **`components/ui/ExportProgress.svelte` is shared with the Recording dialog.** Its ids stay `recording-*` there and `moment-*` here; suites select on them.

## Capture
- **Capture only the canvas.** No HUD DOM, editor, chat, voice or mic may reach a moment.
- **Snapshot synchronously in the frame that drew it.** The tap (`setMomentTap`, called by the recording driver's capture stage while no recording runs) calls `createImageBitmap(canvas, ...)` and transfers the bitmap to `momentEncode.worker.js` so the picture is the frame that was drawn. Without a tap the stage costs one null check: keep it that way.
- **Disarm and forget on leaving Play, entering VR, the setting going off, or being a player of a published game without `play.moments`.** `play.moments` lives in scenePhysics' play block, present only when allowed.
- **The buffer is frozen while the preview is open.** The preview takes the frames (`takeMoment`) and gives them back on close (`returnMoment`).
- **"Recording the last 10 s" is default off, under the key `moment:lastSeconds`.** Off means no tap, no worker and no frame until a take starts. The old key `moment:record` is ignored and removed because it was written without anyone choosing it. A suite about the last seconds seeds `'moment:lastSeconds': '1'`.

## Takes
- **`momentStores.toggleMomentTake` is the one entry.** The buffer registers the handler.
- **A take is a second ring, exempt from the low-memory and frame-cost blockers.** The person asked for it; only `takeLimits` (time or kept bytes, lower on a phone, `takeFull`) ends it, and it says why (`takeEndText`).
- **A take is not given back on close (`returnMoment(frames, true)`), and it is stopped and kept when Play ends under it.** Closing an unmade take asks once. Starting a take drops the last-seconds frames.

## Dialog and keys
- **The dialog eats Escape in a window capture listener.** Otherwise the pointer-lock Escape also leaves Play. It is a menu in Play: HudLayer's `menuWanted` frees the pointer.
- **F8 is a window capture listener in the buffer.** The shortcut table stands down in Play.
- **Issue a clipboard write inside the click, before any await.** Pass the slow part as a promised `ClipboardItem` value, or Safari refuses the write. (`MomentDialog.svelte`: `copyPicture`; `diagnostics.js`: `copyDiagnostics`)
- **Do not change the Standard preset's numbers.** Standard is the baseline existing files were written at. `momentOutputPlan` never goes above the capture; when `limited`, the preset applies from the next capture. (`momentCore.js`: `MOMENT_QUALITY_PRESETS`)
- **The logo label is resolved from stores with no request.** Placement is the pure `momentLogoLayout`; the artwork is `export/badgeLogo.js`, shared with `MadeWithBadge.svelte`.

## The assistant may not control moments
- **Capture start and stop, the always-on switch, quality and logo are never-tier for the AI.** They belong to the person. `prefsCore.NEVER` refuses the words in its two last rows so an older row's reason wins, and no PREFS row may exist for them (a unit row asserts it). Suites `moment-capture-controls`, `moment-share`.

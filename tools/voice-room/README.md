# voice-room: the room test for hands-free voice

An optional tuning tool. It is NOT part of the app build and is never deployed with the app: a stand-alone page
that plays a voice through Web Audio, opens the microphone with echo cancelling, runs the same level detector as
hands-free and logs what it hears.

Why it exists: the hands-free thresholds in `src/lib/ai/handsFreeCore.js` (`HF`: 12 dB above the room floor,
100 ms to start a turn, 320 ms to interrupt, 700 ms / 1200 ms of silence to end one, 350 ms tail guard) come FROM
RECORDINGS (`PHASE0-RESULTS.md` part 1). No real room, loudspeaker, headset or phone has been measured yet. This
page is how to measure one and retune them.

Run it (on a machine whose speakers and microphone may be used; never on a lane host):

    cd tools/voice-room && npm ci && npm run serve

It serves `lab/` on https://<this machine>:8443/ when `certs/localhost.*` of the app exist (phones and the Quest
need https for the microphone), else on http://127.0.0.1:8443/. `OWNER-HOUR.md` is the step list for the hour,
`PHASE0-RESULTS.md` holds the constants and the results (part 2 is still to fill).

- `lab/` the page: `index.html`, `app.js`, `detector.js` (its own copy of the detector maths, with the same
  defaults as `HF`), `level.worklet.js`, `clips/` (short Piper voices, en + ru)
- `tools/summarize.mjs` the downloaded result files to tables: `node tools/summarize.mjs results/*.json`
- `tools/file-run.mjs`, `tools/make-fixtures.mjs` the detector over a folder of recorded clips (`HF_WORK=<folder>`;
  the clips are not in the repository)
- Tests of the tool itself: `npm test` (detector maths + fixtures), `npm run e2e` (headless Chromium, a fake
  microphone, muted). They are not part of the app's unit or e2e runs.

After a room test: put the new numbers into `HF` in `src/lib/ai/handsFreeCore.js` and into `DEFAULTS` in
`lab/detector.js`, update the first test of `tests/unit/handsFreeCore.test.js`, and drop the "from recordings"
sentence from Settings > AI > Voice (`#ai-hf-tuning`) and the changelog note.

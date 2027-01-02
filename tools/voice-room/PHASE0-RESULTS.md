# Phase 0 results: hands-free in a real room

Status: **file run done (Mac, 6 Dec 2026); the room hour NOT yet run.** The constants below are starting values
from files; the hour replaces or confirms them. Owner, 6 Dec 2026: "go ahead with recorded thresholds", so the app
(`src/lib/ai/handsFreeCore.js`, `HF`) ships the "After the file run" column, marked "from recordings, retune with
the room test". When part 2 is filled, carry the "After the hour" column into `HF` and into `lab/detector.js`.

## Constants (for `handsFreeCore.js`)

| Constant | Brief | After the file run | After the hour |
|---|---|---|---|
| Voice above room floor | 12 dB | 12 dB (9 / 15 dB: 7 / 10 splits instead of 8; no difference in B) | |
| Absolute voice minimum | -50 dBFS | -50 dBFS, **only with AGC on** (see A) | |
| Room floor | min over 3 s | min over 3 s, **digital-silence frames skipped** (see C) | |
| Start of a turn | 100 ms | 100 ms | |
| Voice interruption | 320 ms | 320 ms | |
| End of turn | 700 ms | 700 ms | |
| End after a hanging word | 1200 ms | 1200 ms | |
| Tail guard (fixed part) | 350 ms | 350 ms (files cannot tell) | |
| Minimum turn | 250 ms | 250 ms | |

## Part 1: the file run (Mac, files only)

`node tools/file-run.mjs` (writes `out/file-run.json`). Material: fw-handsfree `work/turn` (189 finished utterances:
120 real speakers ru + en, 45 build commands, 24 short answers) and `work/sess` (16 simulated sessions with no
playback, 32 utterances). Each turn clip gets 1 s of its own room level in front (the microphone is open before the
person speaks).

**A. Is a finished utterance one turn?** (+12 dB rule; "gain 20" stands in for the browser's AGC: the real-speaker
clips are studio-quiet, peaks near -44 dBFS)

| Rule | Silence ms | Gain dB | One turn | Split in two or more | Missed |
|---|---|---|---|---|---|
| +12 dB, -50 dBFS | 700 | 0 | 150 | 12 | 27 |
| +12 dB, -50 dBFS | 700 | 20 | 181 | 8 | 0 |
| +12 dB, -50 dBFS | 1200 | 0 | 161 | 2 | 26 |
| +12 dB, -50 dBFS | 1200 | 20 | 188 | 1 | 0 |
| +12 dB, -60 dBFS | 700 | 0 | 165 | 24 | 0 |
| +12 dB, -60 dBFS | 700 | 20 | 179 | 10 | 0 |
| +12 dB, -60 dBFS | 1200 | 20 | 186 | 3 | 0 |

- With AGC-level input the brief's rule keeps 181 of 189 finished utterances whole at 700 ms; 8 (4 %) are split by
  a natural pause inside the sentence. At 1200 ms: 1. The send gate's "voice resumed before the text came back"
  rule can join such a split only when the text is still on its way; not measured here.
- Without gain, -50 dBFS misses 27 quiet real-speaker clips. The hour logs each turn's speech level (card 5,
  "Voice dB") so the -50 dBFS gate is checked on real microphones with AGC on.

**B. Sessions with no playback: interruptions found, false starts** (same for +9, +12 and +15 dB)

| Start rule | Found | False starts |
|---|---|---|
| 100 ms | 32 of 32 | 0 |
| 320 ms | 30 of 32 | 0 |

The two missed at 320 ms are among the short utterances (0.4-0.7 s windows, less voice inside): a very short word
does not interrupt. Expected from the rule.

**C. Found while building the lab (for `voice-hf-core`)**
- A microphone track starts with frames of digital zeros, and a clone with `enabled = false` delivers zeros.
  Fed to the 3 s minimum, they pull the room floor to -120 dB, and for the next 3 s any room noise above
  -50 dBFS counts as voice. The detector must skip zero frames (here: at or below -110 dBFS), not only "not feed
  the detector" while speaking. Unit test "digital silence" in `test/unit/detector.test.js`.
- The floor needs its 3 s window after the microphone opens before a start can be trusted (the lab waits 3.5 s
  before measuring).
- A raw microphone with the app's voice in it (no canceller, no gate) starts a turn on the echo within 200 ms
  (fixture `echo-session`): half-duplex gating is required, as ruled.

## Part 2: the hour (to fill from the owner's files)

`node tools/summarize.mjs results/*.json > results/tables.md`, paste the tables here, then answer:

1. **Tail guard:** worst tail per output, and the fixed part that covers it (column "Suggested guard"). Bluetooth
   speaker especially (under-reported latency).
2. **Thresholds:** false starts per minute, TV off and on; turns ticked "cut me off" / "too slow"; lowest speech level
   against -50 dBFS.
3. **Headphones:** delay median / worst for voice stops; false stops per minute on each output (speakers expected high).
4. **speechSynthesis:** echo peak of the system voice against page audio on the same output (ruling 3).
5. **iPhone:** card 3 tick (clear / quiet / earpiece). **Quest:** echo peak and false stops on its speakers.
6. Beep when listening starts again (brief 12.6): wanted or not.

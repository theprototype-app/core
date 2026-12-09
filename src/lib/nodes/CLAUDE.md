# src/lib/nodes: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Logic nodes: pure stamps, pull vs push
Files: `src/lib/nodes/families/logic.js:238` (`latch`), `src/lib/nodes/families/logic.js:293` (`delay`), `src/lib/nodes/families/triggers.js:63` (keypress `edge`), `src/lib/flowRuntime.js:4016` (`applyNodeTrigger`), `src/lib/flowRuntime.js:3065` (`triggerStampFor`)
- `latch`: set/reset are pure off the stamp log; toggle uses parity (the counter precedent); set/reset clears parity so the halves compose.
- `delay` / `sequence` are fully pure: moment = stamp + offset, withheld until it passes. Why: otherwise stamp-edge consumers fire instantly. A cycle never fires.
- `once`: rearm deletes the entry, so a restamp reads as a fresh pulse.
- Also in this group: a counter `reset` input, a 4-way `select`, and a `sound` trigger input.
- Event consumers split into pull (`triggerStampFor` / value reads) and push (counter / latch / once inside `applyNodeTrigger`). `updateDerivedPulses` bridges them with `replicate: false`. Why: without the bridge, delay -> counter is a silent no-op.
- keypress has `edge: down|up|held`. `up` is the falling edge that hold-to-show needs. The roughly 5/s held re-stamp skips `up` nodes.
- `perRound` / `whilePlaying` and the round cutoff rules: see src/lib/guidance/game.md, "Round-scoped primitives for collectibles". HUD nodes: see src/lib/guidance/hud.md, "HUD flow nodes".

# Logic nodes: rules

Node families for the flow runtime. Flow and game rules load from `.claude/rules/flow.md` and `.claude/rules/game.md`.

## Pure stamps
- **Keep `latch`, `delay`, `sequence` and `once` pure functions of the stamp log.** `latch` set/reset read stamps, toggle uses parity, and set/reset clears parity so the halves compose. `once` rearm deletes the entry, so a restamp reads as a fresh pulse. (`families/logic.js`)
- **Withhold a `delay` / `sequence` moment (stamp + offset) until it passes.** Otherwise stamp-edge consumers fire at once. A cycle never fires.

## Pull and push consumers
- **Bridge derived pulses to push consumers.** Event consumers split into pull (`triggerStampFor`, value reads) and push (counter, latch, once inside `applyNodeTrigger`). `updateDerivedPulses` bridges them with `replicate: false`; without it delay to counter is a silent no-op. (`src/lib/flowRuntime.js`)
- **The held re-stamp of a keypress skips `edge: up` nodes.** `up` is the falling edge that hold-to-show needs. (`families/triggers.js`)

## Runtime slots
- **An action's gate stays in the runtime loop; `fire.run` is only what the node does.** The seen / consumed / stale checks and the node order decide when every peer fires, so a family move keeps them in `updateGameNodes` or `fireHistoric` and never in the definition. (`flowRuntime.js`: `fireNode`)
- **A node's runtime behaviour goes on its definition, not in a type compare in `flowRuntime.js`.** An effect's apply is `tick` / `tickPairs`, an event source names what fires it in `trigger.on` / `trigger.key`, an action node's turn is `trigger.act` (Character) or `fire` (Game, HUD), a HUD node's publish is `hudState`, a trigger-log push is `trigger.push`, and a value source wired straight to an object is `drive`; the runtime finds them by the slot, so a source that skips its slot is never fired. (`registry.js`: `NodeTrigger`, `NodeDrive`)
- **An animation player's `tickPairs` stays `keyed: false`.** It reads its trigger stamp by `node.id` and keys its edge memory by the pair's own `key`; a set member's id rewritten to `node|uuid` finds no stamp. (`families/animation.js`, `flowRuntime.js`: `tickPairsOf`)

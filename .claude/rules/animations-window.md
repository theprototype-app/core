---
paths:
  - "src/components/characters/AnimationsWindow.svelte"
  - "src/components/characters/animationsLayout.js"
  - "src/lib/tpanim/moves*.js"
  - "src/lib/tpanim/movePreview.js"
---
# Animations window: rules
One list of the movements a figure can do, shown moving on that figure, and `animate_parts {action: "list"}` over the same list.

- **Layout lives in `animationsLayout.js` only.** Defaults, sizes and the View switches are data there, so another pick changes one file. A new switch is one row in `LAYOUT_SWITCHES`. Only what the person picked is stored, so what a press does follows the place (row: use at once, big page: try first) until they pick it.
- **The row and the big page share their parts** (snippets in `AnimationsWindow.svelte`). The row is no dialog: the scene beside it stays live, so it re-reads the list when the figure's clips, what plays, or the figures change. (suite `animations-row`)
- **Looking writes nothing.** `moveMaker` makes a clip in memory: no Explorer file, no message, no undo step. A Motion pack clip enters the Explorer at Use. (suite `animations-window`)
- **`useMove` calls the editor's own paths** (`applyClipTo`, `creatureCharacter`, `setAnimationState`). A second write path would lose undo, the late joiner or the lock check.
- **One use is one undo step.** The transport records nothing, so `asOneStep` joins the clip step and a `clipplay` entry (what played before). A redo waits for the clip to be bound again before it plays, or the other people stay still.
- **A figure is posed on a copy, never on the scene's own.** The copy wears plain materials: the real ones carry the scene renderer's shader patches.
- **Draw only pictures in view, within `FRAME_MS`.** The chosen one is drawn every frame, the others take turns. Time comes from the clock, so a slow device shows fewer pictures, not slower movement.
- **Refuse in words.** A clip that moves under 60 % of the figure's bones by name says why (`fitOf`); it is never put on to see what happens.
- **A maker clip name is not what the animal does.** `Run` is a trot and `Sprint` a gallop: say them through `MADE_LABEL`, keep the names, Animation states find clips by them.
- **Import statically inside `movesRun.js`.** An `import()` of a loaded module waits its turn on a busy page: four in a row made opening take seconds. The whole chunk is lazy already.

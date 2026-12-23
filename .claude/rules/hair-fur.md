---
paths:
  - "src/lib/hair/**"
  - "src/lib/cinematic/hairCover.js"
  - "src/components/menu/inspector/HairRows.svelte"
  - "tests/unit/hair*.test.js"
  - "tests/e2e/*hair*.test.cjs"
---
# Hair and fur: rules

## Hair

Scope: the hair look on a mesh (`hairShader.js`: `hairFragment`) and the long hair that grows on it (`hairStrands.js`, `strandsCore.js`).

- **Read `userData.hair` only through `hairOf`.** A file or another person sends it, and the clamps live there; write it with `setObjectHair`, which makes one undo step and one message. (`hairCore.js`, `hairActions.js`)
- **Only the record is shared.** Each screen moves its own strands from the pose, wind and wetness, so never save, send or export a strand or a guide. (`hairStrands.js`: `growHair`)
- **Strands hang under the scene, not under the object.** They are one instanced draw a head and follow it through the guide texture; a new root kind must be in `CONTENT_ROOTS` or a clean view hides it. (`cleanView.js`)
- **Never import `src/lib/hair/` from code a page boots with.** `arrayTick.js` loads `hairRuntime.js` with the first scene that has hair.
- **Keep the drawing in the `scene-effects` build group and what the Inspector or the AI reads in `coat-record`.** A module both read, put in `scene-effects`, makes those panels download the strands; `npm run check:lazy-groups` after a build shows it. (`vite.config.ts`)
- **Growing is slow and stays bounded.** One head a look, a rest after each, a cap on heads, vertices and strands by device; a new reason to grow again must pass the same wait. (`hairRuntime.js`: `grow`, `hairStrands.js`: `HEADS`, `LEVEL`)
- **A field that only changes numbers goes in `write`, not in `SHAPE`.** A field in `SHAPE` grows the head again for each step of a slider. (`hairStrands.js`: `SHAPE`, `strandKey`)
- **Measure a hair's length in the world, along its own direction.** A head can be stretched or resized, and a length in mesh space then bends or shortens the hair. (`strandsCore.js`: `combGuides`)
- **An error in the simulation stops that head only.** The tick runs inside a draw, so what it throws must be caught there or the picture is lost. (`hairStrands.js`: `onBeforeRender`)
- **Change the strand shader and its Cinematic twin together.** `strandVertex` and the strand colours exist once in GLSL and once in TSL. (`hairShader.js`, `cinematic/hairCover.js`: `strandNodes`)
- **Wet hair takes its wetness from the rain code and gets no film of its own.** The strands' material is `neverWet`, and the surface shader leaves hair out, or the water is drawn twice. (`hairStrands.js`, `weather/wetShader.js`: `TP_HAIR`)
- **Judge the look in the app on a real GPU.** A software renderer shows shader errors and shapes, but thin strands and glints look different there.

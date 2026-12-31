---
paths:
  - "src/lib/hair/**"
  - "src/lib/cinematic/hairCover.js"
  - "src/components/menu/inspector/HairRows.svelte"
  - "tests/unit/hair*.test.js"
  - "tests/e2e/*hair*.test.cjs"
  - "src/lib/fur/**"
  - "src/lib/cinematic/furCover.js"
  - "src/components/menu/inspector/FurRows.svelte"
  - "tests/unit/fur*.test.js"
  - "tests/e2e/fur-*.test.cjs"
---
# Hair and fur: rules

## Hair

Scope: the hair look on a mesh (`hairShader.js`: `hairFragment`) and the long hair that grows on it (`hairStrands.js`, `strandsCore.js`).

- **Read `userData.hair` only through `hairOf`.** A file or another person sends it, and the clamps live there; write it with `setObjectHair`, which makes one undo step and one message. (`hairCore.js`, `hairActions.js`)
- **Only the record is shared.** Each screen moves its own strands from the pose, wind and wetness, so never save, send or export a strand or a guide. (`hairStrands.js`: `growHair`)
- **Strands hang under the scene, not under the object.** They are one instanced draw a head and follow it through the guide texture; a new root kind must be in `CONTENT_ROOTS` or a clean view hides it. (`cleanView.js`)
- **Never import `src/lib/hair/` from code a page boots with.** `arrayTick.js` loads `hairRuntime.js` with the first scene that has hair.
- **Keep the drawing in the `scene-effects` build group and what the Inspector or the AI reads in `coat-record`.** A module both read, put in `scene-effects`, makes those panels download the strands; `npm run check:lazy-groups` after a build shows it. `furCore.js` and `hairCore.js` import nothing; what looks at the meshes is in `furParts.js`. (`vite.config.ts`, unit `furRecordLight`)
- **Growing is slow and stays bounded.** One head a look, a rest after each, a cap on heads, vertices and strands by device; a new reason to grow again must pass the same wait. (`hairRuntime.js`: `grow`, `hairStrands.js`: `HEADS`, `LEVEL`)
- **A field that only changes numbers goes in `write`, not in `SHAPE`.** A field in `SHAPE` grows the head again for each step of a slider. (`hairStrands.js`: `SHAPE`, `strandKey`)
- **Measure a hair's length in the world, along its own direction.** A head can be stretched or resized, and a length in mesh space then bends or shortens the hair. (`strandsCore.js`: `combGuides`)
- **An error in the simulation stops that head only.** The tick runs inside a draw, so what it throws must be caught there or the picture is lost. (`hairStrands.js`: `onBeforeRender`)
- **Change the strand shader and its Cinematic twin together.** `strandVertex` and the strand colours exist once in GLSL and once in TSL. (`hairShader.js`, `cinematic/hairCover.js`: `strandNodes`)
- **Wet hair takes its wetness from the rain code and gets no film of its own.** The strands' material is `neverWet`, and the surface shader leaves hair out, or the water is drawn twice. (`hairStrands.js`, `weather/wetShader.js`: `TP_HAIR`)
- **Colours by hand are `hair.map`, one string in the record: change it only through `hairMapActions.js`.** A place is a way out from the middle of the head, not a hair, so another cut keeps its colours. `hairMap.js` is lazy; what the shaders read is in `hairMapShader.js`, and its Cinematic twin is `handNodes` in `hairCover.js`. It has up to four layers (`LAYERS`): the colour itself, `lights` (how much = the share of thin tresses that take it) `inner` (shown by depth, `hmLow`, and all of it seen from inside) and `strand` (whole locks picked one by one, drawn in front of their neighbours by `hmTop`). One layer is written as `h1.`, more as `h2.`. (units `hairMap`, `hairMapActions`)
- **A press on another cut is answered before it grows.** `hairRuntime.js` `signDrawn()` puts "Preparing hair" in a picture first, then grows; every way out (drawn, taken off, picked back) goes through `signOff()`. A new way to pick a cut calls `askHair()` (`hairAsked.js`), or the first hair on a bare head comes without the line. (`haircut-wait`, `hairSign.test.js`)
- **The hair toolbox's layout is `hairToolsLayout.js` alone**: tools, order, place and first settings. The brush (`hairBrush.js`) loads `hairRuntime.js` by `import()`, never statically, or the strands leave their own file. (`npm run check:lazy-groups`, unit `hairPick`, e2e `hair-toolbox`)
- **The Cinematic strand has no value left to hand from a corner to a pixel.** Put a new one in the fourth number of one that is there. (unit `hairCover`, "few enough values")
- **Judge the look in the app on a real GPU.** A software renderer shows shader errors and shapes, but thin strands and glints look different there.

## Fur and grass
- **Read a record through `furOf`, never raw.** A peer's or a file's numbers are stored as they came; the read is where they are clamped. (`furCore.js`)
- **A coat is a child of the scene, not of its object.** Under the object it would be copied by duplicate, paste and kits, and saved. It carries `userData.local`, and `furCopies.test.js` guards it. (`furRuntime.js` `grow`)
- **List a new drawn part in `CONTENT_ROOTS` and in photo mode's `meshKind`.** Otherwise clean pictures hide it, or a path-traced photo calls it flat text. (`cleanView.js`, `photo/photoCore.js`)
- **A coat asks more than `visible` whether its mesh is drawn.** A broken object has an empty layer mask, only inside the render call; one a full scene set aside sits on `REDUCED_LAYER`. Ask the first while drawing and the rest between frames. (`furRuntime.js` `see`, `tick`)
- **Nothing grows on a mesh that is drawn as something else.** Many copies in one mesh, a cloth and a rope keep the painted coat; add the next such kind there. (`hairRuntime.js` `hangs`)
- **Read `_fur` through `furPaint`, never straight off the geometry.** Any file or program can bring one, of any size; it counts only with one entry a point. A program sets it with `part.fur()`, and every kit step that rebuilds a part's points has to carry it along. (`furCore.js`, `sandbox/guestBuild.js`)
- **How much is drawn is this device's own: change it only in `FUR_LEVELS`.** Nothing about a level is saved or sent. `furGovernor` steps down one level, compares, and gives it back when the picture got no faster (a 30 Hz screen, a heavy scene): fur is taken only where it is the cause. Otherwise it hardly steps up, since a coat that comes and goes looks worse than a plain one. A headset gets the painted coat.
- **One record is one animal.** Its meshes share the hairs by skin area and one length; `bareParts` keeps eyes and claws bare. Do not give each mesh its own budget. (`herd`)
- **Bound what a scene can ask for.** Coats, parts, undercoat triangles and mesh points have caps, and more than four grass grounds share four grounds' blades. A new cost needs a cap too. (`mown`, `heavy`)
- **Guard every pose with `Number.isFinite`.** One NaN in the lag stays in it for good, and the coat never comes back.
- **No blade or hair may thin out below a pixel.** It turns into dots. Take whole blades away instead: near a ring's border a blade is there or not. A wider ring starts well inside the one before it, since alone it covers less. (`furShader.js` `fuHere`)
- **Say when a coat has another shape: count `shadowShape` up.** Hair and fur bend in their shader, and a shadow map is drawn only when something it shows changed, so without it the old shadow stays. Only for a change one can see: at rest it must not count. (`reshape`, `shadowUpdates.js`)
- **Look the sun's shadow up above the coat, not at the root.** A coat that reads its own shadow is speckled. (`SHADE_AT`)
- **Set `fine.samples` from drawn frames with a coat in view, with the linger.** It rebuilds the composer's buffers, so a blinking animal would flash the picture; an idle view draws no frames and must not count. Ambient occlusion reads the same flag and steps back, since it takes one depth a pixel. (`watch`, `postEffects.js`)
- **Change `furShader.js` and `furCover.js` together.** The Cinematic view draws the same roots with its own nodes. A shape changed on one side only makes the coat jump when the view is switched.
- **Tag shader text `/* glsl */`.** The build strips comments from tagged text only.
- **Judge a look change blind, old and new side by side.** Finer, more bent hairs sounded better and lost: the coat closed less well.

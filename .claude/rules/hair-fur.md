---
paths:
  - "src/lib/hair/**"
  - "src/lib/fur/**"
  - "src/lib/cinematic/hairCover.js"
  - "src/lib/cinematic/furCover.js"
  - "src/components/menu/inspector/HairRows.svelte"
  - "src/components/menu/inspector/FurRows.svelte"
---
# Hair, fur and thick grass: rules

Records on objects (`userData.hair`, `userData.fur`), drawing on each device. Wetness and wind come from their own fields.

## Fur and grass
- **Read a record through `furOf`, never raw.** A peer's or a file's numbers are stored as they came; the read is where they are clamped. (`furCore.js`)
- **A coat is a child of the scene, not of its object.** Under the object it would be copied by duplicate, paste and kits, and saved. It carries `userData.local`, and `furCopies.test.js` guards it. (`furRuntime.js` `grow`)
- **List a new drawn part in `CONTENT_ROOTS` and in photo mode's `meshKind`.** Otherwise clean pictures hide it, or a path-traced photo calls it flat text. (`cleanView.js`, `photo/photoCore.js`)
- **How much is drawn is this device's own: change it only in `FUR_LEVELS`.** Nothing about a level is saved or sent. `furGovernor` only steps down, since a coat that comes and goes looks worse than a plain one. A headset gets the painted coat.
- **One record is one animal.** Its meshes share the hairs by skin area and one length; `bareParts` keeps eyes and claws bare. Do not give each mesh its own budget. (`herd`)
- **Bound what a scene can ask for.** Coats, parts, undercoat triangles and mesh points have caps, and more than four grass grounds share four grounds' blades. A new cost needs a cap too. (`mown`, `heavy`)
- **Guard every pose with `Number.isFinite`.** One NaN in the lag stays in it for good, and the coat never comes back.
- **No blade or hair may thin out below a pixel.** It turns into dots. Take whole blades away instead: near a ring's border a blade is there or not. A wider ring starts well inside the one before it, since alone it covers less. (`furShader.js` `fuHere`)
- **Look the sun's shadow up above the coat, not at the root.** A coat that reads its own shadow is speckled. (`SHADE_AT`)
- **Set `fine.samples` from drawn frames with a coat in view, with the linger.** It rebuilds the composer's buffers, so a blinking animal would flash the picture; an idle view draws no frames and must not count. Ambient occlusion reads the same flag and steps back, since it takes one depth a pixel. (`watch`, `postEffects.js`)
- **Change `furShader.js` and `furCover.js` together.** The Cinematic view draws the same roots with its own nodes. A shape changed on one side only makes the coat jump when the view is switched.
- **Tag shader text `/* glsl */`.** The build strips comments from tagged text only.
- **Keep drawing and records in their two files.** `coat-run` holds the drawing, `coat-record` the clamps the Inspector and AI fields read. A static import of the runtime from either would fetch all the drawing. (`vite.config.ts`, `check-lazy-groups.cjs`)
- **Judge a look change blind, old and new side by side.** Finer, more bent hairs sounded better and lost: the coat closed less well.

---
paths:
  - "src/lib/softbody/**"
  - "src/components/menu/inspector/SoftSection.svelte"
  - "src/lib/ai/propPaths/areas/soft.js"
  - "tests/e2e/cloth-rope*.test.cjs"
  - "tests/unit/soft*.test.js"
  - "tests/unit/tear*.test.js"
  - "tests/unit/clothLook.test.js"
  - "tests/e2e/cloth-tear*.test.cjs"
---
# Cloth and ropes: rules

`userData.cloth` / `userData.rope` on a plain mesh; each device simulates its own folds. The engine's step: `physics.md`.

## Who sees what
- **Send settings, never particles.** Every device steps its own cloth from the same settings, wind clock and poses, so folds may differ a little and nothing about them is sent or saved. (`softRuntime.js`)
- **Never let cloth push a scene body.** It lives in a rapier world of its own with the scene's shapes copied in, or two peers would each move the same box. (`softWorld.js`, `softRows`)
- **A rope that carries a load is a joint in the simulation's world, on the stepping peer only.** Tie it before `RAPIER.stepWorld`, and drop it with `dropLiveJoint`. (`softLoad.js` `syncRopeLoads`)
- **Write through `setSoft` only.** It is one permission check, one undo step and one `objectparams` message; the Inspector, the AI and the pin picker all use it. (`softSet.js`)
- **Read settings through `clothOf` / `ropeOf`, never from `userData` directly.** They clamp what a peer or a file sent: pins, sizes, lengths, numbers that are not numbers. (`clothCore.js`, `ropeCore.js`)
- **Clear `points` when `pin` changes to an edge.** Single points hold together with an edge, so old ones would keep the cloth up. (`propPaths/areas/soft.js`)
- **Take time from the flow's effect time.** `settleSoftNodes` sets the clock the wind is read at, so a late joiner sees the same gust. (`softLoad.js` `clock`)

## Loading
- **`softProps.js` is the only eager file and stays as small as it is.** It rides the play page's boot. Everything else is asked for with `softNow()?.x`, or `await loadSoft()`.
- **Keep the folder in the `soft-run` lazy group, not in the engine's file and not in `first-use`.** The Inspector and the AI import from it statically and must not fetch the engine; `first-use` allows no static importer. A new outside importer is listed in `scripts/check-lazy-groups.cjs`. (`vite.config.ts`)
- **Await `loadSoft()` before code that needs the object at once.** `/create Cloth flag` returns null while the chunk loads and makes the object later. (`geometries.svelte.js`)

## Drawing
- **The authored mesh stays flat; the folds are a separate mesh at scene root.** The authored draw is emptied only inside the render bracket, so saves, peers and edit tools read the real mesh. (`dress`, `undress`)
- **An export, a photo or an outline asks for the drawn folds.** Use `softExportGeometry` or `softSurfaceOf`, and hide `__softVisual`, or the flat sheet is drawn with or instead of the cloth. (`photoRender.js`, `subdivProp.js`, `Outline.svelte`)
- **Never change the person's material.** The drawn sheet's material inherits from it, so a change on the object shows at once and nothing of the weave or the light through it is saved or sent. It is the only one: a second look for cloth goes into the same place. (`clothLook.js`: `dress`)
- **Keep the cloth's own shadow offsets.** `HANGS` and `LIES` push the sheet away from the light in its depth pass; without them a thin sheet shades itself in saw teeth. A material with `alphaTest` keeps the default. (`softRuntime.js`)
- **Smooth with `2S - SS`, not with one average.** A plain average shrinks the corners and the table pokes through. (`softDraw.js` `softenSheet`)
- **Keep the hem flat and tapered.** A round one reads as piping, and a side thinner than a pixel sparkles. (`writeHem`)

## Cost
- **Stay inside `BUDGET`.** It caps particles per cloth and per scene for desktop, phone and headset, and a step over 5 ms halves the rate for all cloth. Over the cap a cloth stands still and says why in `softNotes`; a test scene must stay under it too. (`softRuntime.js`)
- **Count what a step costs too, not particles alone.** What touches what decides the price, so `makeBrake` stops the farther half when steps stay over 50 ms and tries again later; every new stepping loop goes through `charge`. (`softWorld.js`, `softRuntime.js`)
- **`self` (folds touch) about doubles a step.** Turn it on for a preset only where layers meet: a gathered curtain, a tablecloth's corners. Phones and headsets ignore it, and so does a sheet whose cells are under 3 cm. (`softPresets.js`)

## Tests
- **Judge folds by picture, state by numbers.** `cloth-rope-views` is the pixel suite and runs on a real GPU; `cloth-rope` and `cloth-rope-edit` run anywhere.
- **Wait for a cloth to settle, not for a time.** It is simulated out of sight for a second before it is first shown, longer on a slow machine. (`SETTLE_S`)
- **The drawn cloth wears a copy of the material, and marks reach it from both sides.** Rain and deep relief write `defines` on the object's material and on the drawn one; a copy that kept only one of them stayed dry, or missed a later edit. (`clothLook.js: dress`, section 7 of `cloth-rope-edit`)

## Tearing
- **One peer decides where cloth tears, everyone cuts the same rips.** Folds differ from device to device, so a peer that judged its own cloth would tear it elsewhere; a rip goes out as `clothtear` and only the kit's authority adds one. (`tearRuntime.js`: `decides`, `judge`)
- **A rip is a segment in the sheet's own rest space, never particle or triangle numbers.** A phone's sheet is coarser than a desktop's and has other numbers. (`tearCore.js`: `part`)
- **Damage from a run is never saved and has no undo; damage a cloth is made with is a setting.** Run rips live in a map and go when the run ends; `worn` and `cuts` are in `userData.cloth.tear` and take the normal settings path. (`tearRuntime.js`: `clearTears`, `tearCore.js`: `tearOf`)
- **Everything from a save, the wire or a tool goes through `tearOf` or `ripsOf`.** They cap the counts and drop what is not a finite number; a new field gets its limit there and in `wireValidate.js`.
- **A received list keeps to the caps too.** The sender's caps are no promise: cut through `received`, never `tornSheet` on wire data. (`tearWorld.js`)
- **At a cap a cloth stops tearing; it never slows down.** Each rip makes the soft body anew, so pieces, particles and rips all have a limit, lower on a phone or headset. (`tearWorld.js`: `admit`, `TEAR_BUDGET`)
- **Do not use the engine's own tearing.** Its pieces become bodies of their own, differ per device and have no limit; the sheet is cut here and its particles put back moving as they moved. (`tearWorld.js`: `carryOn`)
- **The stored mesh stays the whole flat sheet.** Torn geometry is the drawn surface only; an export or a photo asks for it. (`softRuntime.js`: `softExportGeometry`)
- **Tearing loads with the first cloth, never at boot.** Boot code asks `softNow()?.x` or awaits `loadSoft()`; importing a runtime file (`tearRuntime.js`, `tearWorld.js`, `tearDraw.js`, `tearNodes.js`) from there puts the solver in the Play boot. (`softProps.js`: `loadSoft`)
- **Compare pictures of torn cloth by its gaps, not by area or pixels.** Folds and rags move between two shots, so an area check passes or fails by chance. (`cloth-tear-edit.test.cjs`: `gapsIn`)
- **The cloth world steps with plain `world.step`, not `stepWorld`.** Nothing in it is a rigid body that moves by itself, and the looks were judged with Rapier's own contact reach. (`softRuntime.js: step`)
- **A sheet the brake stopped is not cut until it moves again.** Its new body would start enabled and run outside the budget. (`softRuntime.js: charge`, `it.run`)
- **A new cloth setting must still fit the wire's cap.** A block over it is dropped and nobody is told. (`wireValidate.js: smallBlock`, `tearWire.test.js`)

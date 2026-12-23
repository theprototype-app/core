---
paths:
  - "src/lib/softbody/**"
  - "src/components/menu/inspector/SoftSection.svelte"
  - "src/lib/ai/propPaths/areas/soft.js"
  - "tests/e2e/cloth-rope*.test.cjs"
  - "tests/unit/soft*.test.js"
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
- **Never change the person's material.** Light through cloth is a copy that follows it (`litMaterial`), on plain standard, opaque, double-sided materials only. (`softLit.js`)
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
- **The drawn cloth wears a copy of the material (`softLit.js`), and the copy keeps `defines`.** Rain and deep relief mark materials there; three's `copy()` clears them, so a cloth stayed dry and compiled again at every scan. (section 7 of `cloth-rope-edit`)

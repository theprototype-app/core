# testing: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## A two-page "in phase" check compares clocks, not poses
Files: none (general rule)
- Reading a pose on each page in two evaluates compares frames rendered hundreds of ms apart on a loaded box. Tick, read the clock and the wall time in one task per page.

## A canvas element outlives its context
Files: `src/components/editors/ModelPreview.svelte:90`
- "Is it still rendering" must read pixels. Why: `canvas.width` and the element count survive a context teardown, so a check on them cannot fail.

## A check cannot see a leak the fixture does not contain
Files: `src/lib/autosave.js:324` (`pruneMissing`)
- Build the world a guard should exclude (sky, gravity, a scene-level flow node) before trusting it. Why: with the pruning removed, "selection and nothing else" stayed green on a scene that had none of them.
- `pruneMissing` cannot drop the scene's own flow graph (it asks if a graph's object exists; the scene graph has none), so a prefab would carry the scene logic.

## A check that pins a literal pins a silent second premise
Files: `tests/e2e/collectibles-v2.test.cjs`
- Assert the property (joiner agrees with host), reading the reference at run time. Why: `=== 1` depended on earlier sections and the round clock.
- Pick a fixture by reading its state. Why: a gem left on `scope: player` keeps its pulse local by design.

## A suite that supplies its own entry point hides a missing one
Files: `src/stores/appStore.js:55` (`shaderEditorClose`)
- Drive the real opener. Why: the Shader tab shipped with 20 green checks and no way to open it, because the suite set `shaderEditorClose` directly.
- The two "+" add-menus (DockTabs.svelte and Flow.svelte) keep separate item lists.

## `ObjectLoader` cannot rebuild a `WireframeGeometry`
Files: none (general rule)
- Craft a stale edit-overlay fixture with a plain `BufferGeometry`. Why: otherwise the parse returns null (the check read -1) for an unrelated reason.

## A synthetic event does not travel the path a real one does
Files: `src/components/editors/AnimationWindow.svelte`
- Assert native-menu blocking with real right-clicks and a window-level listener watching `defaultPrevented`. Why: `new MouseEvent('contextmenu')` passed while the menu still appeared.
- Block `contextmenu` with a direct listener on the pane root. Why: svelte delegates it, so chrome that stops events on the way up stops it too.

## Do not count the undo stack to assert one entry per gesture
Files: `src/lib/history.js:626` (`recordEntry`)
- Assert that one undo reverts the whole drag, then redo. Why: `recordEntry`'s LIMIT trim evicts the oldest entry, so the depth can read +0.

## A geometric assertion measures the part that moves
Files: none (general rule)
- Measure inside the band, min or max by the direction the feature pushes. Why: "how far does the mesh reach" read the same for a flat chamfer and a hollow one, which moves only interior rings.

## A guard whose adversarial case is not adversarial proves nothing
Files: none (general rule)
- Use an input the fallback gets wrong. Why: Subdivide's authored partition was checked on a flat box face, where derivation gives the same four sub-quads; only a non-planar quad differs (4 authored vs 1 derived).
- Compute the counterfactual in-test: clear the stored data, re-run the derived path, assert the numbers differ.

## Measure a rotation from the centroid, never the bounding-box centre
Files: none (general rule)
- Why: a rotated set's box changes shape. A 1-degree rotate measured 1.51 and a 10-degree one 16.1; the centroid reads 1.000 / 10.000. A loose 12-degree tolerance hid it.

## A synthesized grip must keep clear of every handle
Files: `src/lib/uvEditor.js`
- Why: the placed UV origin outranks vertex picking, so a rotate grip on the furthest point dragged the origin.
- Add a premise check that the press started the intended gesture (`gesture === 'drag'`).

## A rotation guard needs an angle
Files: none (general rule)
- Measure the swept angle of the selection's centroid about an off-centre origin. Why: "pivot did not move" and "distances kept" also hold for a compounding rotation (it read 0.0 degrees, not 90: eight 90-degree steps are five full turns).
- Pick a step count that does not land wrong on right: a 4-step sweep reads 360 = 0.

## A relative check cannot see a stale selection
Files: none (general rule)
- Anchor on the coordinate the user clicked and demand nothing is left a pixel behind. Why: after a UV commit renumbers indices, `du === 1/64` still held for points that had all drifted to another cluster (4 of 6 corners stranded).

## A synthesized grip must be a real point whose pixel is the target
Files: none (general rule)
- Pick from the selected points and confirm with `elementFromPoint` that the pixel is the canvas. Why: (uMax, cv) had no corner, so the press panned; the furthest corner sat under a chrome button.
- Re-frame between sections: a rotate can push the mapping outside 0..1.

## A buffer-level check cannot see a shattered mesh: assert the triangles
Files: `tests/e2e/terrain-carve.test.cjs`
- For any op that rebuilds geometry assert: count divisible by 3, and no edge longer than the lattice it came from (24.04m on a 1m grid broken, 1.62m fixed). Why: vertex count, peer agreement, one message and one undo entry all stayed green on a garbage mesh.

## A repeat carve converges, it is not idempotent
Files: `src/lib/terrainCarve.js:106` (`carveAlongSpline`)
- Test convergence. Why: the shoulder is a partial lerp toward the bed, so a second pass moves it further (251 columns, then 152); an idempotence test passes vacuously.
- Measure both passes in the same unit: columns pre-expansion vs vertices post-expansion (251 vs 876) read as false divergence.

## A check that cannot fail is not a check
Files: none (general rule)
- A position assertion needs a tight band and a starting state that forces the behaviour (expand every section, scroll to the bottom first). Why: "the label is below the sticky header" is true when nothing scrolls at all, so it passed with the deep link broken.

## Probe a viewport point in the phase you click in
Files: `tests/e2e/mesh-edit-popup.test.cjs:108`
- A point probed while a floating panel is closed may be covered when it reopens. Why: mesh-edit-popup found an empty pixel with the toolbox closed; a taller toolbox then covered it and the click correctly did nothing.
- When a canvas click does nothing, print `document.elementFromPoint` at that pixel before reading handler code.

## The happy path does not prove a guard
Files: none (general rule)
- A guard redundant on the happy path needs the one state it exists for staged. Why: a fan and its applier link both survived deletion until a suite did that.

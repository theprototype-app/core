---
paths:
  - "tests/**"
---
# Testing: rules

How to design a check that can fail. Harness and suite mechanics are in `tests/e2e/CLAUDE.md`.

## A check must be able to fail
- **Make every new check fail once before trusting it.** Remove the guard or stage the broken state and see red. A guard that is redundant on the happy path needs the one state it exists for staged, or it can be deleted with the suite still green.
- **Force the behaviour with the starting state, and use a tight band.** "The label is below the sticky header" is true when nothing scrolls at all: expand every section and scroll to the bottom first.
- **Build the world a guard should exclude into the fixture.** "Selection and nothing else" stays green on a scene with no sky, gravity or scene-level flow node to leak.
- **Use an adversarial input the fallback gets wrong, and compute the counterfactual in the test.** Stored data that equals what derivation would give (a flat face) proves nothing: clear the stored data, re-run the derived path and assert the numbers differ.
- **Drive the real entry point.** A suite that sets the open-state store itself hides a feature with no way to open it. Where two menus keep separate item lists (the dock "+" and the flow "+"), cover both.
- **Assert the property, not a literal.** Read the reference at run time (joiner agrees with host): `=== 1` also pins whatever earlier sections and clocks happened to leave. Pick a fixture by reading its state, not by position.
- **"Is it still rendering" must read pixels.** `canvas.width`, the element count and a `visible` flag all survive a context teardown or a blank draw.

## Measuring the right thing
- **Assert one undo entry by behaviour, not by stack depth.** One undo reverts the whole gesture, then redo restores it; the history limit evicts the oldest entry, so the depth can read +0. (`history.js`: `recordEntry`)
- **After any op that rebuilds geometry, assert the triangles.** Index count divisible by 3 and no edge longer than the lattice it came from; vertex count, peer agreement and one undo entry all stay green on a shattered mesh. Suite `terrain-carve`.
- **Measure the part that moves.** "How far does the mesh reach" reads the same for a flat chamfer and a hollow one; measure inside the band, min or max by the direction the feature pushes.
- **Measure a rotation as the swept angle of the centroid about an off-centre origin.** A bounding-box centre changes with the box's shape, and "pivot did not move, distances kept" also holds for a rotation that compounds. Pick a step count whose wrong answer is not a full turn (four 90 degree steps read 0).
- **Anchor on the absolute coordinate the user clicked.** A relative check (`du === 1/64`) still holds when a renumbered selection has drifted to another cluster; demand that nothing is left behind.
- **Test convergence where an op lerps toward a target, not idempotence.** A second pass legitimately moves further, so an idempotence test passes vacuously or fails falsely; compare both passes in the same unit.
- **Add a premise check that the press started the intended gesture.** A synthesized drag that lands on another handle or on chrome tests a different gesture and may still pass.
- **Build a stale edit-overlay fixture with a plain `BufferGeometry`.** `ObjectLoader` cannot rebuild a `WireframeGeometry`, so the parse returns null for an unrelated reason.

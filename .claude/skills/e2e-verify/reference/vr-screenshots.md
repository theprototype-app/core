# VR-eye screenshots

Reference for the `e2e-verify` skill: read the part you need (grep the bold rule or the suite name), not the whole file. Older notes say `window.__stores`: that object is gone, read it as the test facade `window.__tp.test.v1`, reached from Node with `h.t(page)` (see `tests/e2e/CLAUDE.md`).

## VR-eye screenshots (34 B4) — "which eye sees it" and "is it occluded" as pictures

`tests/e2e/vrEyes.cjs` renders the two headset eyes OFF-SCREEN the way three's WebXRManager
does: eye cameras ±IPD/2 from the head, layer masks by three's formula (left eye = layer 1,
right eye = layer 2), an `isXRRenderTarget` sRGB target (tone mapping + encode as in the
headset), and a plain `renderer.render(scene, eye)` so every onBeforeRender seam (LOD, kit
instancing, the VR panel overlay's depth clear) runs with the EYE camera. Use it with
`fakeXR.install` in any vr-* suite:

- `eyes.shoot(page, {size})` → `{left, right, pair}` PNG Buffers + the masks;
  `eyes.save(page, prefix)` writes `prefix-left/right/pair.png` — LOOK at them.
- `eyes.visibility(page, nameOrUuidOrType)` → per eye `{visiblePx, footprintPx, fraction}`:
  pixels that change when the object is hidden vs. its footprint drawn alone. 1 = fully
  visible, 0 = occluded or not drawn by that eye.
- The head is `globalCamera` unless `{head: {position, yaw, pitch}}`.
- TRAP: the eye target is NOT multisampled — an MSAA target read back as all zeros.

`scripts/eye-shots.cjs <scene.tpscene> [--mode play|interact|edit] [--views <level>]` takes eye
pairs of any scene file (spawn, or every level viewpoint) for a lane's evidence. Proof suite:
`vr-eye-shots` (helper both eyes in Edit / neither in Interact / left only when planted on
layer 1; a plain mesh behind a box hidden vs. the same mesh as `api.vrPanel` on top).



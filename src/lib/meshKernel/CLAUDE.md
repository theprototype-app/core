# src/lib/meshKernel: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Headless mesh kernel contract
Files: `src/lib/meshKernel/kernel.js:15` (IDs are slots), `src/lib/meshKernel/three.js`, `src/lib/meshKernel/API.md`
- The app reaches `meshKernel/` only lazily, through `src/lib/meshSession.js`. Do not import it from boot code. The mesh operators run on it (see src/lib/guidance/mesh-edit.md, "One edit session").
- It is a headless face-vertex mesh in flat typed arrays (BMesh disk + radial cycles). No three.js in the core: `three.js` is the one adapter that imports it.
- Vertex/edge/face IDs are stable: IDs are slots, never reused until `compact()`, which returns old -> new maps.
- It supports n-gons, per-corner attributes, material per face, and a CSR `SpatialHash`.
- Triangulation exists only as output (a per-face cache with order keys), so geometry -> kernel -> geometry is value-identical. Every mesh of every scene is held to that.
- Import welds by exact equality. Why: lossless; a sphere's uv seam stays open. `weld: 1e-4` is the editor's tolerance, passed explicitly.
- Adapters speak the current CSR packing and `meshgeo` fields, plus optional ID channels.
- One-page API: `src/lib/meshKernel/API.md`.

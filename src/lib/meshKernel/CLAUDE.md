# Mesh kernel: rules

A headless face-vertex mesh in flat typed arrays. One-page API: `API.md`.

- **Do not import the kernel from boot code.** Reach it from lazy chunks (the edit session goes through `src/lib/meshSession.js`).
- **Keep three.js out of the core.** `three.js` in this folder is the one adapter that imports it.
- **Vertex, edge and face ids are slots.** They are never reused until `compact()`, which returns old-to-new maps; hold ids across edits, remap after a compact. (`kernel.js`)
- **Triangulation exists only as output.** Geometry to kernel to geometry is value-identical, and every mesh of every scene is held to that.
- **Import welds by exact equality.** That is lossless (a sphere's uv seam stays open). The editor's tolerance is passed explicitly as `weld: 1e-4`.

# src/modules: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Module notes from core
Files: `src/modules/vrsleeve/module.js`
- `vrsleeve` packages the VR sleeve; its rules are in `src/lib/vr/CLAUDE.md`, "VR sleeve". VR feature modules use the generic hook registries there, never edits to vrControls.
- A module cannot add object-menu entries today (`registerMenu` is a sidebar button) and there is no `api.commitGeometry`; an installable module cannot import core. The race module owns lap logic for that reason (see src/lib/guidance/scene-objects.md, "Flatten: terrain carve and spline drape").

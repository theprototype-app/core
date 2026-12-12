<!-- 2.0 CHANGELOG fragment (lane 20-save-shape, C3: FORM-07b, FORM-09): folded into CHANGELOG.md at the release, then deleted. -->

### Scenes and files
- Crash recovery now keeps the same scene data as a saved scene, from the same code. A sound you trimmed is still trimmed after a reload and Restore; before, the trim was lost. <!-- 20-save-shape -->
- Trimming a sound now counts as a change, so the scene is marked as edited and crash recovery saves it. <!-- 20-save-shape -->
- A crash-recovery copy left by an older version is brought up to date the same way its scene file would be when it opens. <!-- 20-save-shape -->
- New page [`SCENE-FORMAT.md`](SCENE-FORMAT.md): every top-level field of a scene file, when it is written and since which revision. It is generated from the table the app itself saves through. <!-- 20-save-shape -->
- Saved scenes are unchanged: same fields, same order, same values. A brand new empty scene no longer writes an empty `sequences` field. <!-- 20-save-shape -->

### Tests and tooling
- One table lists the fields of a scene file (`src/lib/format/sceneFields.js`). A save can only write a field that is in the table, and tests fail when the table, the save code, crash recovery, the docs page or any scene file in the repository disagree. New suite save-shape. <!-- 20-save-shape -->
- Opening a scene no longer writes a run-time mark (`__graph`) onto the scene data it was opened from: the node editor's store keeps its own copy of each node. No saved file had the mark; a test that saved, opened and saved again saw it. <!-- 20-save-shape -->

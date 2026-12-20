### Fixed

- **A save can no longer write an empty scene and call it saved.** When the file would hold no objects while the scene shows objects the scene data does not hold, the save is refused and says why, and the scene's last good version stays. Before, a scene whose data had fallen out of step with the screen after a long idle saved as a sky-only file with a normal "saved" answer.
- **A save says what the file holds.** The AI's save answer now carries `objectCount`, `bytes`, what was left out (`leftOut`: drafts, objects spawned in Play) and a `warning` when the scene shows more than the file took, also for a guest's Save on host. The "Scene saved" toast shows the file size next to the object count.
- **`list_scene` and the save read the scene that is on screen.** If the scene data points at an old copy of the scene, it is put right first and the list says so. The list also says how many objects are drafts or spawned copies that a save leaves out (`notSaved`).

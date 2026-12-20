### Fixed

- **Reconnect keeps the newest copy.** When the link between two people drops for a few seconds and both go on working, each object now ends on both screens as the copy that was changed last, and an object removed meanwhile stays removed. Before, the two sides swapped copies: your change went to the other person while their old copy came back to you.
- **A host that reloads gets the session's scene, not an older autosave.** When the host's page comes back and restores a copy from before the guests' latest changes, the guests' newer objects replace it and what they removed stays removed.
- **A host that reloads while only an AI is connected gets its scene back.** The AI's page now hands the scene to its own host when the host's page comes back empty. Before, the scene stayed on the AI's page alone.
- **Save on host never writes an empty file for a full scene.** If the host's page holds no objects while the asking page does, the save is refused and says why, also for the AI's `scene` save.

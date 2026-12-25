### Added
- **Animations window.** Every movement a figure can do in one place: its own clips, the ones made for its body (four legs), the Motion pack, the avatar motions, clips of other figures and clip files. Each is shown moving on your own figure before anything in the scene changes. Find one by name, use it, and everyone in the session sees it. One undo takes it back. Open it from Inspector ▸ Character ▸ Animations or the object menu.
- A clip that was made for another skeleton says so in the list, with the reason, instead of being tried and looking broken.
- **Connected AI:** `animate_parts` with action `list` tells which movements fit a figure and how to use each. `creature` takes `clip` to make just one.

### Changed
- The Animations window replaces the Apply clip dialog and the Make four-legged clips menu. "Moves like" (its body, wolf or dog, cat) and "Use all" are in the window.

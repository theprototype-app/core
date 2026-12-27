### Added
- **Animations window.** Every movement a figure can do in one place: its own clips, the ones made for its body (four legs), the Motion pack, the avatar motions, clips of other figures and clip files. Each is shown moving on your own figure. Find one by name, use it, and everyone in the session sees it. One undo takes it back. Open it from Inspector ▸ Character ▸ Animations or the object menu.
- The movements are a low row under the figure, with the scene in sight, also on a phone. One press uses a movement, one undo gives back what played before. The 87 movements of the Motion pack show as moving pictures from one small file (about 100 KB), so looking through them no longer loads 6 MB. Prefer a big page that shows a movement large first? View ▸ Place ▸ Big page. What a press does is a switch there too.
- A clip that was made for another skeleton says so in the list, with the reason, instead of being tried and looking broken.
- **Connected AI:** `animate_parts` with action `list` tells which movements fit a figure and how to use each. `creature` takes `clip` to make just one.

### Changed
- The Animations window replaces the Apply clip dialog and the Make four-legged clips menu. "Moves like" (its body, wolf or dog, cat) and "Use all" are in the window.

### Fixed
- Two movements put on a figure right after each other: the second person sees the last one play, not the first in the list.
- A movement that was used before is played again instead of being added a second time.

### Fixed

- **A script that runs out of room no longer slows or breaks the scripts beside it.** When a scene's code nests or
  recurses too deep, the app starts its script engine again, the other scripts, HUD elements and behaviours carry on,
  and the code that did it stops with a notice on its node.

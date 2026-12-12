# Template defs: rules

One file per scene template, authored into scenes and cards by `scripts/author-templates.cjs`.

## Layout
- **A new template is a new `<slug>.cjs` that exports the def, plus one row in `index.cjs`.** `index.cjs` is the one ordered table (`TEMPLATE_FILES`, `MODULE_DEFS`); the level list is `LEVEL_FILES` in `scripts/level-templates.cjs`.
- **Put no defs in `author-templates.cjs` (the runner) or `level-templates.cjs` (a thin loader).** Shared builders sit beside the defs: `_builders.cjs`, `_contest.cjs`, `_level-kit.cjs`.
- **A refactor here keeps the DEFS dump and the authored output byte-identical.**
- **A module-owned def is read from the sibling modules checkout as `modules/<id>/<id>.def.json`.** The module owns its template's def, so the card and the module cannot drift; do not copy it here. (`index.cjs`: `MODULE_DEFS`)
- **Do not merge the games' HUD helpers into one shared shell.** Their pause panels differ in numbers, and a module-owned game authors its own HUD.

## The def schema
- **The comment block at the top of `author-templates.cjs` is the schema reference.** Update it with any new field.
- **An unknown object `type`, light kind or block shape throws.** Never fall back to a default shape silently.
- **`anim: '<preset>'` makes an authored clip only.** Wire a Play Animation node to run it.
- **A directional light's shadow frustum is fitted to the built meshes.** `fit: false` opts out.
- **Iterate with `--def <file.json>`.** A def with the same slug replaces the built-in one, with no edit to the table.
- **`thumb.sceneGroups` is additive.** It names scene-root module groups cloned into the card render (a module's world can be scene-root content); absent, the output is byte-identical.

## Custom sky
- **`env` builds a customPreset saved and replicated as the ordinary environment singleton.** Read its gradient and ground fields only through `skyGradientOf` and `skyGroundOf`; they are additive, and older peers see the bottom colour flat. (`src/lib/environment.js`)
- **The `env-ground` disc hides in wireframe and passthrough, and the shadow catcher stands down while it shows.** (`src/lib/environment.js`: `ENV_ROOT`)

## The card (thumbnail)
- **The card shows the scene's own look.** Sky, fog, env rig, authored lights and shadows; a dark game gets a dark card.
- **Tone mapping on the card is the post stack's tone-mapping entry, else none.** That is what a composed desktop frame shows.
- **The card camera is `thumb.camera`, then `view`, then a projected 3/4 fit.** Floor slabs and camera markers are excluded from the fit.
- **Render the card on the real GPU and check the printed `GPU: ...` line.** `tests/e2e/helpers.cjs` picks the ANGLE backend per platform; a software renderer changes the look.

## Suites
- e2e `game-dungeon-realms`, `game-untangle`, `game-football`: they read their scene and module zip from env paths or a sibling modules checkout, and `game-football` skips, never fails, when every source misses.

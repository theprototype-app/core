# scripts/templates: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## One file per template
Files: `scripts/templates/index.cjs:14` (`TEMPLATE_FILES`), `scripts/templates/_builders.cjs:17` (`graphBuilder`), `scripts/level-templates.cjs:10` (`LEVEL_FILES`), `scripts/author-templates.cjs`
- In `scripts/templates/` each def is `scripts/templates/<slug>.cjs`, which exports the def.
- Shared builders sit beside the defs: `_builders.cjs` (gray + graphBuilder), `_contest.cjs`, and `_level-kit.cjs` for the kit levels.
- `templates/index.cjs` is the one ordered table (TEMPLATE_FILES + MODULE_DEFS). The level list is `level-templates.cjs`'s LEVEL_FILES.
- `author-templates.cjs` is the runner (schema doc, flags, browser drive), and `level-templates.cjs` is a thin loader. Do not put defs in either.
- A new template is a new file plus one row in the table.
- The one-file-per-template layout is byte-identical to the former single file on the DEFS dump and on authored output. A refactor here must keep both identical.

## Module-owned defs, thumb.sceneGroups and the HUD-helper region
Files: `scripts/templates/index.cjs:75` (`MODULE_DEFS`), `scripts/author-templates.cjs:197` (`.def.json` path), `scripts/author-templates.cjs:1369` (`thumb?.sceneGroups`)
- `scripts/author-templates.cjs` has a `MODULE_DEFS` loader region; the list itself is in `templates/index.cjs` (`football`, `dungeon-realms`, `untangle`).
- Those defs are read from the sibling modules checkout as `modules/<id>/<id>.def.json`. Why: a template's def is owned by its module, so the card and the module cannot drift.
- `thumb.sceneGroups` is additive: it names scene-root module groups that are cloned into the card render. Why: a dungeon's world is scene-root content, so the card showed a lone arch. Absent, the output is byte-identical.
- The HUD-helper region is a separate region. Extracting a shared `gameShellHud` was measured and declined: Stars Room's pause panel differs from Towers in eight numbers, and Football's HUD is authored by its module. Do not merge them.
- Suite `game-dungeon-realms` (64 checks, two peers + a late joiner; env DUNGEON_REALMS_TPSCENE / DUNGEON_KIT_ZIP / DUNGEON_REALMS_ZIP / MODULES_REPO).
- Suite `game-untangle` (46 checks; env UNTANGLE_TPSCENE / UNTANGLE_ZIP).
- Suite `game-football` (102 checks; the scene comes from the scenes feed @format-2, the zip from a packed sibling modules checkout). It skips, never fails, when every source misses.

## The author kit def schema
Files: `scripts/author-templates.cjs:85` (def schema comment block), `scripts/author-templates.cjs:219` (`--def`)
- The def schema is the comment block at the top of `scripts/author-templates.cjs`. That block is the reference.
- Primitives include `capsule`, `plane`, `ring`, `icosahedron`/`dodecahedron` and `box.bevel`.
- Lights include `spot`, `directional` and `hemisphere`. A directional light's shadow frustum is fitted to the built meshes. `fit:false` opts out.
- Materials accept `physical`, `toon`, `flatShading` and `side`.
- Object flags: `pick:'through'`, `origin`, `anim:'<preset>'` and `particles:'<preset>'`.
- `anim:'<preset>'` makes an authored clip only. Wire a Play Animation node to run it.
- An unknown object `type` throws. Why: it used to become a cone silently.
- `--def <file.json>` iterates on a def without editing DEFS. A def with the same slug replaces the built-in one.

## Custom sky in a template def
Files: `scripts/author-templates.cjs:144` (ENV schema), `src/lib/environment.js:288` (`skyGradientOf`), `src/lib/environment.js:294` (`skyGroundOf`), `src/lib/environment.js:206` (`env-ground`), `src/lib/environment.js:202` (`ENV_ROOT`)
- `env: {preset:'custom'|<base>, exposure, background:'#hex'|{top, bottom}, fog, ground:{color,roughness}, sun:{color,intensity,dir}, hemi}` builds a customPreset. It is saved and replicated as the ordinary environment singleton.
- environment.js has two additive customPreset fields. Read them only through `skyGradientOf` and `skyGroundOf`.
- The gradient is a cached gradient CanvasTexture background. Older peers see the bottom colour flat.
- The ground is an `env-ground` disc in ENV_ROOT. It is hidden in wireframe and in passthrough, and the shadow catcher stands down while it shows.

## The template card (thumbnail)
Files: `scripts/author-templates.cjs:40` (`thumb.camera`), `scripts/author-templates.cjs:366` (`GPU: ` print), `tests/e2e/helpers.cjs:131` (per-platform ANGLE)
- The card shows the scene's own look: sky, fog, env rig, authored lights, shadows.
- Tone mapping on the card is the post stack's tone-mapping entry, else none. Why: that is what a composed desktop frame shows (the toneMapping gotcha).
- The card camera is `thumb.camera`, then `view`, then a projected 3/4 fit. Floor slabs and camera markers are excluded from the fit.
- The card renders on the real GPU (helpers.cjs picks ANGLE per platform). The run prints `GPU: ...`.
- A dark game gets a dark card.

## HUD text alignment in authored templates
Files: `src/components/hud/HudElement.svelte:391` (`justify-content` from align)
- In `HudElement.svelte` a text or timer box takes `justify-content` from `style.align`, so a single centred line is centred.

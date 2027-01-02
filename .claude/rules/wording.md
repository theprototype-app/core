---
paths:
  - "src/**/*.svelte"
  - "**/*.md"
  - "changes/**"
  - "static/**/*.txt"
---
# Wording house rules

For text people read: app UI, tooltips, messages, docs, READMEs, changelog fragments in `changes/`.

1. **No em dash.** Use a full stop, a colon or a comma.
2. **No aside between two dashes.** Use parentheses or a second sentence.
3. **Ranges and minus signs keep their own characters** (the en dash in `0.5–3×`, the U+2212 minus). Never
   "fix" them.
4. **No colour emoji in the UI.** Use a Lucide icon, a text glyph or a custom SVG (`scripts/check-emoji.cjs`).

- **`scripts/check-wording.cjs` (`npm run check:wording`, CI) is a ratchet on rules 1 and 2 in `src/`.** Comments,
  `src/lib/ai` (model-facing text), the bare dash used as a "no value" glyph and a line marked `wording-ok` are
  not counted. The counts in `scripts/wording-baseline.json` may only go down: lower them with
  `node scripts/check-wording.cjs --write` in the commit that removes the dashes. Never raise a count to get green.
- **Kept as written:** changelog history before 2.0, and the `## x.y.z — Title` changelog heading shape (a release
  script parses it).
- **Shortcut text goes through `src/lib/keyLabel.js`:** `keyLabel(combo)` for labels (platform glyphs), `keyText`
  for prose. Never hard-code "Ctrl" or "Cmd" in UI text.

# src/lib/svg: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## SVG allow-list sanitiser
Files: `src/lib/svg/svgSanitize.js:776` (`isSanitisedSvg`), `src/lib/svg/svgSanitize.js:36` (`SVG_MAX_BYTES`), `src/lib/svg/svgItem.js`, `src/lib/explorer.js:233` (`svgKindOf`)
- `svgSanitize.js` is an allow-list sanitiser: the output is built from tables, never filtered from the input.
- `<style>` and `class` are resolved into attributes and not written.
- The sanitiser is a fixed point: sanitising its own output changes nothing (`isSanitisedSvg`).
- Limits: `SVG_MAX_BYTES` (2 MB) and `SVG_MAX_CSS` (256 KB).
- Every loop must be linear, with no regex lookbehind. Why: Safari before 16.4 lacks lookbehind. The 2 MB timing rows assert that 2x size costs at most 3x time.
- `svg/svgItem.js` is the one lazy chunk that draws or reads a library SVG, and it re-sanitises first.
- `explorer.js` `svgKindOf` decides the kind: a record is kind `svg` only while its bytes are the sanitiser's output, otherwise `text` (nothing draws it). So a peer's bytes are held to the list in `writeItemNow` (`src/lib/explorer.js:822`).
- Never import `svgItem` from `explorer.js`. Why: it must stay a lazy chunk.
- Suites: vitest `svgSanitize`, e2e `svg-explorer`.

# SVG: rules

The SVG sanitiser and the one chunk that draws library SVGs.

## Sanitiser
- **Build the output from the allow-list tables, never by filtering the input.** `<style>` and `class` are resolved into attributes and not written. (`svgSanitize.js`)
- **Keep the sanitiser a fixed point.** Sanitising its own output changes nothing; `explorer.js` `svgKindOf` relies on it: a record is kind `svg` only while its bytes are the sanitiser's output, otherwise `text` (nothing draws it). (`svgSanitize.js`: `isSanitisedSvg`)
- **Keep every loop linear and use no regex lookbehind.** Older Safari lacks lookbehind, and the size limits (`SVG_MAX_BYTES`, `SVG_MAX_CSS`) only protect a linear pass; unit `svgSanitize` asserts that 2x size costs at most 3x time.

## Loading
- **Reach `svgItem.js` only through a dynamic import.** It is the one lazy chunk that draws or reads a library SVG (it sanitises again first); a static import from `explorer.js` pulls it into boot.
- **Hold a peer's SVG bytes to the allow-list on write.** (`src/lib/explorer.js`: `writeItemNow`)
- Suites: unit `svgSanitize`, e2e `svg-explorer`.

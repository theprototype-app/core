# Bundled HDRIs

All five are **CC0** (public domain) from [Poly Haven](https://polyhaven.com/hdris), at their 1k size
(1024×512 Radiance RGBE), unmodified. The `.png` cards here are tone-mapped previews baked by
`scripts/hdri-bake.cjs`.

Since roadmap 59 (T3) the `.hdr` files themselves are NOT in the app: they live in the packs repo's
[`hdri/`](https://github.com/theprototype-app/packs/tree/main/hdri) folder and download the first time a
sky is picked (the ref-pinned jsDelivr mirror, kept in the browser's Cache Storage). An exported game
still carries the one sky its scene uses.

| preset | file | Poly Haven asset | author(s) |
|---|---|---|---|
| Clear sky | `kloofendal_48d_partly_cloudy_puresky_1k.hdr` | [Kloofendal 48d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | Greg Zaal, Jarod Guest |
| Meadow | `meadow_2_1k.hdr` | [Meadow 2](https://polyhaven.com/a/meadow_2) | Sergej Majboroda |
| Sunrise | `spruit_sunrise_1k.hdr` | [Spruit Sunrise](https://polyhaven.com/a/spruit_sunrise) | Greg Zaal |
| Starlight | `dikhololo_night_1k.hdr` | [Dikhololo Night](https://polyhaven.com/a/dikhololo_night) | Greg Zaal |
| Photo studio | `studio_small_09_1k.hdr` | [Studio Small 09](https://polyhaven.com/a/studio_small_09) | Sergej Majboroda |

## Bundled photo textures

`static/textures/cc0-set-v1.webp` holds six **CC0** (public domain) albedo maps from [Poly Haven](https://polyhaven.com/textures),
each resized from its 1k diffuse map to one 512 px tile of a 3 x 2 atlas (WebP). They work offline: set_material
names them as patterns. A changed set is a new file (`cc0-set-v2.webp`), never an edit of this one.

| tile | name | Poly Haven asset | author(s) |
|---|---|---|---|
| 0 | cobbles | [cobblestone_01](https://polyhaven.com/a/cobblestone_01) | Rob Tuytel |
| 1 | plaster | [painted_plaster_wall](https://polyhaven.com/a/painted_plaster_wall) | Amal Kumar |
| 2 | thatch | [thatch_roof_angled](https://polyhaven.com/a/thatch_roof_angled) | Rob Tuytel, Dimitrios Savva |
| 3 | old-planks | [brown_planks_03](https://polyhaven.com/a/brown_planks_03) | Rob Tuytel |
| 4 | cast-concrete | [concrete](https://polyhaven.com/a/concrete) | Rob Tuytel |
| 5 | floor-tiles | [brown_floor_tiles](https://polyhaven.com/a/brown_floor_tiles) | Rob Tuytel |

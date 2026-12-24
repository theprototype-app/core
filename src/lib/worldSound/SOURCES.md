# Sources of the world sounds

`takes.mp3` holds 30 short recorded takes (grass, wood, stone; walk, run, land, light hit, hard hit; two of each), 15 s in all.
Each take was cut from one of the recordings below, high-passed at 40 Hz, brought to one peak level and faded at its end. The
first 0.2 s hold a click that lets the app find the decoder's own delay. `takes.js` says where each take starts.

Licence of every recording: Creative Commons Zero 1.0 (public domain dedication, https://creativecommons.org/publicdomain/zero/1.0/),
as stated on its Freesound page on 25 December 2026. CC0 asks for no credit; it is given here so that each sound can be traced.
The cuts come from the site's public preview files, not from the original uploads.

| Recording | Author on Freesound | Page | Used for |
|---|---|---|---|
| Walking on dry grass | MicheleFalleri | https://freesound.org/s/578453/ | grass-walk-1, grass-walk-2 |
| Stomping Footsteps on Grass | sillygrizzlies | https://freesound.org/s/635057/ | grass-run-1, grass-run-2, grass-hard-1 |
| Dog Jumps Off Tree On Grass | qubodup | https://freesound.org/s/827435/ | grass-land-1 |
| Falling on grass_01 48000 | Dreadman247 | https://freesound.org/s/841851/ | grass-land-2 |
| Stone Drop on Grass 3.wav | dichardson | https://freesound.org/s/570976/ | grass-light-1, grass-hard-2 |
| Bouncy Ball Bouncing on Dry Grass | NathanaelBray | https://freesound.org/s/650976/ | grass-light-2 |
| Footsteps_Wood_Walk_Mono.wav | Nox_Sound | https://freesound.org/s/543685/ | wood-walk-1, wood-walk-2 |
| 021 pasos corriendo sobre madera 3.wav | holisoysilvi | https://freesound.org/s/610174/ | wood-run-1, wood-run-2 |
| Footsteps on hollow wood | florianreichelt | https://freesound.org/s/459970/ | wood-land-1, wood-land-2 |
| Single Rock hitting wood 4.wav | worthahep88 | https://freesound.org/s/319227/ | wood-light-1 |
| Wood Hit | alegemaate | https://freesound.org/s/364691/ | wood-light-2 |
| Impact: Wood - Hitting Blocks | Sheyvan | https://freesound.org/s/521010/ | wood-hard-1, wood-hard-2 |
| footsteps-concrete-asphalt.wav | audioninja001 | https://freesound.org/s/455056/ | stone-walk-1, stone-walk-2 |
| Running Concrete | LewisEmmott5 | https://freesound.org/s/732563/ | stone-run-1, stone-run-2 |
| Jumps Concrete | LewisEmmott5 | https://freesound.org/s/732580/ | stone-land-1, stone-land-2 |
| Stone - Throwing pebbles | Vrymaa | https://freesound.org/s/734669/ | stone-light-1, stone-light-2 |
| Stone on Stone Hit | xtra1 | https://freesound.org/s/858891/ | stone-hard-1, stone-hard-2 |

Gravel, metal and water have no recordings: `kit.js` makes them from noise bursts, ringing bodies, grains and bubbles. The
papers those parts follow are named at the top of that file. No generated (AI model) sound and no output of another sound
program is in here.

The levels in `EVEN` (kit.js) bring every set to the same loudness for its kind of step or hit (loudest 50 ms, high-passed at
100 Hz: walk -23, run -19, land -16, light -27, hard -14 dB). Measure them again when a recipe changes.

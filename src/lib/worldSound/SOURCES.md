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

## The version "Recorded" of gravel, metal and water

`takes-recorded.mp3` holds 30 more takes, cut and marked the same way, from these recordings. Licence of each: Creative Commons
Zero 1.0, as stated on its page on 25 December 2026. ("Recorded" grass, wood and stone play the takes of `takes.mp3` as they are.)

| Recording | Author on Freesound | Page | Used for |
|---|---|---|---|
| walking_in_gravel.wav | C-V | https://freesound.org/s/509253/ | gravel-walk |
| Footsteps_Gravel+Dirt_5 | Joao_Janz | https://freesound.org/s/571959/ | gravel-run |
| Feet Land On Gravel.wav | danhelbling | https://freesound.org/s/272376/ | gravel-land-1 |
| Human jumping down to gravel w/ impact | DeqstersLab | https://freesound.org/s/819656/ | gravel-land-2 |
| Gravel Impacts and Falls.wav | lolamadeus | https://freesound.org/s/179341/ | gravel-light, gravel-hard |
| Footsteps On Metal | IENBA | https://freesound.org/s/834029/ | metal-walk |
| Metal Grate Running | Oilcan03 | https://freesound.org/s/786977/ | metal-run |
| Stomping on FireEscape.wav | RossBell | https://freesound.org/s/389433/ | metal-land |
| item drop hard metal thin steel wire | MeanRaccoon | https://freesound.org/s/829695/ | metal-light |
| Iron Hits.wav | Mrthenoronha | https://freesound.org/s/371353/ | metal-hard-1 |
| Metal Impact 2 | Yoyodaman234 | https://freesound.org/s/334679/ | metal-hard-2 |
| Walking in Puddles | pascalcolors | https://freesound.org/s/787465/ | water-walk |
| Splashing Footsteps Shallow Water | ChristopherJngs | https://freesound.org/s/861369/ | water-run |
| Splashing Stomps Impacts Shallow Water | ChristopherJngs | https://freesound.org/s/861370/ | water-land |
| Water Splash | alegemaate | https://freesound.org/s/364700/ | water-light-1 |
| Rock Splash | Fission9 | https://freesound.org/s/583348/ | water-light-2, water-hard-2 |
| Rock Splash 8 | deadrobotmusic | https://freesound.org/s/609953/ | water-hard-1 |

## The version "Generated"

`takes-wood.mp3` and `takes-generated.mp3` were made with MOSS-SoundEffect 2.0 (OpenMOSS team), run on our own computer from short
text prompts such as "footsteps on wood". Its code and weights are Apache-2.0 and it states no terms for what it makes
(https://huggingface.co/OpenMOSS-Team/MOSS-SoundEffect-v2.0, read on 25 December 2026). The takes were cut and levelled like the others.

## The version "Mixed"

Grass, wood and stone: the takes of `takes.mp3` with made grit around them. The other nine have no recordings: `kit.js`
makes them from noise bursts, ringing bodies, grains and bubbles. The papers those parts follow are named at the top of that file.
No output of another sound program is in here.

## Which version is the best one (`BEST` in surfaces.js)

The first six:

Two hearing models named the surface of every sound without knowing it, and two judges marked pictures of the sounds without
knowing the version (25 December 2026). Score = the share named right / 10 + the mean mark; under half a point apart is a tie, and
then the version that needs no extra file is taken. Nobody has compared them by ear yet.

| | Mixed | Recorded | Generated | Best |
|---|---|---|---|---|
| Grass | 15.8 | 15.8 | 13.4 | Mixed |
| Gravel | 17.8 | 14.9 | 12.6 | Mixed |
| Wood | 14.5 | 14.7 | 17.0 | Generated |
| Stone | 9.4 | 9.4 | 7.2 | Mixed |
| Metal | 17.2 | 14.5 | 13.0 | Mixed |
| Water | 17.2 | 14.8 | 9.0 | Mixed |

Sand, snow, dirt, glass, fabric and rubber (26 December 2026) are only made. Two judges who saw pictures and numbers without knowing the
version preferred the made ones over takes from CC0 recordings for five of the six, snow was a tie, so the recordings are not in the app. The
recipes were set by where real recordings have their energy and how long they last. Nobody has compared them by ear yet.

The levels in `EVEN` and `EVEN_OF` (kit.js) bring every set to the same loudness for its kind of step or hit (loudest 50 ms, high-passed at
100 Hz: walk -23, run -19, land -16, light -27, hard -14 dB). Measure them again when a recipe changes.

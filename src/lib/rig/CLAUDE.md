# src/lib/rig: rules

Rules for walk, servo and constraints are in `.claude/rules/animation.md`, for the rig tools in `.claude/rules/ai-animation-tools.md`.

- **Expect helper bones in `skeleton.bones`.** A helper (`userData.tpHalf`) turns half as far as the bone beside it and is not `isBone`, so lists of bones leave it out. Code that reads skin indices counts a helper's skin with the bone it follows. Unit `halfLive`. (`halfLive.js`, `halfMark.js`)
- **Never key, send or save a helper's pose.** It is worked out from the bone it follows on every copy; only a file for other apps gets keys. (`halfTracks.js`)
- **From the last easing on, a point takes a new bone only while it has room (four, a limb on two rungs).** Easing spreads a point over more bones than it can hold; a cut afterwards makes new steps, which tear when the leg bends. Guard: unit `rigEase`. (`bodyWeights.js`: `cutToFour`, `fourHolder`; unit `bendMend`)
- **Mend tears by trying, never by averaging.** The bend test takes a neighbour's weights only where the skin then tears less; averaging torn triangles hangs paws on the chest and makes ten times more tears. Guard: unit `bendMend`. (`bendMend.js`)

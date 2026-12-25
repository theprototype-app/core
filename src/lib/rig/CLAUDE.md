# src/lib/rig: rules

Rules for walk, servo and constraints are in `.claude/rules/animation.md`, for the rig tools in `.claude/rules/ai-animation-tools.md`.

- **Expect helper bones in `skeleton.bones`.** A helper (`userData.tpHalf`) turns half as far as the bone beside it and is not `isBone`, so lists of bones leave it out. Code that reads skin indices counts a helper's skin with the bone it follows. Unit `halfLive`. (`halfLive.js`, `halfMark.js`)
- **Never key, send or save a helper's pose.** It is worked out from the bone it follows on every copy; only a file for other apps gets keys. (`halfTracks.js`)
- **Cut to four bones a point before the last easing, and let that easing add no bone.** Easing spreads a point over more bones than it can hold; a cut afterwards makes new steps, which tear when the leg bends. Guard: unit `rigEase`. (`bodyWeights.js`: `cutToFour`, `easeSkin`)

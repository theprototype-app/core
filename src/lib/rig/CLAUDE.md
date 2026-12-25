# src/lib/rig: rules

Rules for walk, servo and constraints are in `.claude/rules/animation.md`, for the rig tools in `.claude/rules/ai-animation-tools.md`.

- **Expect helper bones in `skeleton.bones`.** A helper (`userData.tpHalf`) turns half as far as the bone beside it and is not `isBone`, so lists of bones leave it out. Code that reads skin indices counts a helper's skin with the bone it follows. Unit `halfLive`. (`halfLive.js`, `halfMark.js`)
- **Never key, send or save a helper's pose.** It is worked out from the bone it follows on every copy; only a file for other apps gets keys. (`halfTracks.js`)

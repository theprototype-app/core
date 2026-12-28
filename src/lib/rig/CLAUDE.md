# src/lib/rig: rules

Rules for walk, servo and constraints are in `.claude/rules/animation.md`, for the rig tools in `.claude/rules/ai-animation-tools.md`.

- **Expect helper bones in `skeleton.bones`.** A helper (`userData.tpHalf`) turns half as far as the bone beside it and is not `isBone`, so lists of bones leave it out. Code that reads skin indices counts a helper's skin with the bone it follows. Unit `halfLive`. (`halfLive.js`, `halfMark.js`)
- **Never key, send or save a helper's pose.** It is worked out from the bone it follows on every copy; only a file for other apps gets keys. (`halfTracks.js`)
- **Mend tears by trying, never by averaging.** The bend test takes a neighbour's weights only where the skin then tears less; averaging torn triangles hangs paws on the chest and makes ten times more tears. Guard: unit `bendMend`. (`bendMend.js`)
- **The skull is one hard piece (`headStiff.js`), set before the mending, and nothing after it may change its points.** A soft skull melts in a howl and the eye stands out of it. What lies on it (eyes, teeth) follows one bone, a tongue the jaw. Guard: unit `bodyBends`.
- **No helper in the neck, and no easing of the weights.** A helper there made rings and a step in the nape; easing smeared the leg bones over each other and made rubber legs, although the count of torn edges fell. Judge a change by pictures and by leg thickness, never by the torn count alone. Guard: unit `bodyBends`.
- **A point takes a new bone only while it has room (four, a limb on two rungs).** A cut afterwards makes new steps, which tear when the leg bends. (`bodyWeights.js`: `cutToFour`, `fourHolder`; unit `bendMend`)
- **A leg is straight between its joints.** Its bones share only the skin within 1.25 leg radii of a joint (`shortBend.js`); shared over the whole forearm it bends like a hose and gets thin at the wrist. A wider zone needs a new round of pictures.
- **A coarse leg gets points before it is weighed (`jointRings.js`), decided by place, not by triangle.** Both sides of a seam must be cut alike or the skin opens. A fine leg comes back untouched. Guard: unit `legBends`.
- **A loose scale or fur card takes the average of the skin under all of it, and bends up to half with that skin** (`loosePiece.js`), less where a test pose would pull it over 1.8 times or press it under half. By its root alone it stands up like a spike in a fold; fully stiff it leaves a bare patch at a sharp elbow; fully bent it tears. Guard: unit `legBends`.

---
paths:
  - "src/lib/ai/playTool.js"
  - "src/lib/ai/playToolCore.js"
  - "src/lib/travelHold.js"
  - "tests/unit/playCheck.test.js"
  - "tests/e2e/connector-play-check.test.cjs"
---
# Play check: rules

Scope: `play_mode {do: "check"}`, where an AI runs Play on the person's screen, reports, and puts things back. Play and press rules: `ai-app-tools.md`. Grants: `ai-consent.md`.

## Consent
- **A check asks on its own kind.** An Always for starting and stopping Play never covers a check, and an Always for a check covers later checks only. (`playToolCore.js`: `CHECK_KIND`)
- **A No to Play also refuses a check, not the other way round.** A check starts Play, while refusing a check says nothing about Play. (`playTool.js`: `playModeTool`)
- **The question says what this run will do.** Seconds and places are in the prompt, so build it from the checked plan. (`playTool.js`: `playModeTool`; `playToolCore.js`: `checkPlan`)

## When it may run
- **Only with nobody else connected, and never on top of a Play or simulation.** What happens in Play counts for everyone, and the run could not be put back. (`playTool.js`: `checkRefusal`, `runCheck`)
- **Check again after the answer and after the lazy imports.** Play, a peer or a simulation can arrive while the question is open; headset and busy are checked when the answer comes. (`playTool.js`: `runCheck`)
- **One check at a time, paced per page, with capped length and places.** An app with Always must not keep the screen in Play. (`playTool.js`: `checking`; `playToolCore.js`: `CHECK_PER_MINUTE`, `CHECK_MAX_SECONDS`, `CHECK_MAX_STOPS`)
- **Only a check teleports the player to objects or points.** A plain start only picks where Play begins. (`playTool.js`: `placePlayer`, `startPlay`)

## Putting it back
- **Stop and restore even when the run throws.** Each step is on its own, so one failure does not leave the tab in Play. (`playTool.js`: `runCheck`)
- **If someone joins mid-run, write nothing back.** Their copy would differ from a change made around the wire; the answer says so. (`playTool.js`: `runCheck`)
- **Say what was not restored.** The scene verdict compares each object's place, rotation, size, shown, parent, colour and opacity; game state and HUD are written back but not compared, so add a field to the comparison and the put-back together. (`playTool.js`: `objectStates`, `putStatesBack`; `playToolCore.js`: `stateDiff`)
- **End early if the person leaves Play, and leave their view where they put it.** (`playTool.js`: `runCheck`)

## Travel
- **A Play the person did not start never opens another scene.** Hold game travel before the start and through the put-back, and report what was asked. (`travelHold.js`: `holdNodeTravel`; `playTool.js`: `startPlay`, `endTravelHold`)

## Report
- **Diagnostics lines in the answer are redacted and capped.** The log can hold secrets. (`playTool.js`: `runCheck`)

// phone-host-handoff: one battery entry of play-sim-successor (split by case): the stepper's tab is hidden (a phone switching apps): the handoff in its handler, and the silence rule without it.
// Three pages. The cases themselves: tests/e2e/lib/playSimSuccessor.cjs.
//   APP_URL=https://localhost:7750/ node tests/e2e/play-sim-successor-away.test.cjs
process.env.SS_CASES = 'away,awaysilent,awaypaused,awaykit,awayleave,awaysilentpaused';
require('./lib/playSimSuccessor.cjs');

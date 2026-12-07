// phone-host-handoff: one battery entry of play-sim-successor (split by case): the stepper's page is frozen (its JS stopped by CDP, links up): the handoff on freeze, and the silence rule + the epoch without it.
// Three pages. The cases themselves: tests/e2e/lib/playSimSuccessor.cjs.
//   APP_URL=https://localhost:7750/ node tests/e2e/play-sim-successor-frozen.test.cjs
process.env.SS_CASES = 'frozen,frozensilent,frozenpaused,frozenkit,frozensilentpaused';
require('./lib/playSimSuccessor.cjs');

// mac-play-sim-successor-3: one battery entry of play-sim-successor (split by case, each under 5 min on the Deck):
// a joiner whose own question held the host learns that a run is on. The cases themselves: tests/e2e/lib/playSimSuccessor.cjs.
//   APP_URL=https://localhost:7750/ node tests/e2e/play-sim-successor-gatedjoin.test.cjs
process.env.SS_CASES = 'gatedjoin';
require('./lib/playSimSuccessor.cjs');

// mac-play-sim-successor-3: one battery entry of play-sim-successor (split by case, each under 5 min on the Deck):
// the stepper closes its tab with two peers left. The cases themselves: tests/e2e/lib/playSimSuccessor.cjs.
//   APP_URL=https://localhost:7750/ node tests/e2e/play-sim-successor-three.test.cjs
process.env.SS_CASES = 'three';
require('./lib/playSimSuccessor.cjs');
